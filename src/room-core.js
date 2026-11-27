// Lógica de sala compartilhada entre o servidor Node (server.js) e o
// Cloudflare Durable Object (worker.js). Toda regra de permissão e segurança
// mora aqui, para os dois ambientes se comportarem igual.
//
// O adaptador `io` fornece:
//   room              código da sala
//   maxPeers          limite de pessoas
//   peers()           [{ data, rl }] — todas as conexões (inclui pendentes)
//   send(peer, msg)   envia JSON
//   save(peer)        persiste peer.data
//   close(peer, code) encerra a conexão
//   load()/store(st)/clear()  estado da sala
//   ice()             Promise<RTCIceServer[]>

export const ROOM_RE = /^[a-z0-9][a-z0-9-]{2,31}$/;
export const MAX_MSG_BYTES = 64 * 1024;
const CHAT_HISTORY = 60;
const RECONNECT_GRACE_MS = 5 * 60 * 1000;

export const DEFAULT_SETTINGS = Object.freeze({
  lobby: false,     // sala de espera: anfitrião aprova cada entrada
  locked: false,    // ninguém novo entra
  present: 'host',  // 'host' = só anfitrião e quem ele liberar; 'all' = todos
  ink: true,        // tinta e ponteiro dos participantes
  reactions: true,
  chat: true,
});

export const clean = (s, max) => String(s ?? '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, max);
const isColor = (c) => typeof c === 'string' && /^#[0-9a-f]{6}$/i.test(c);
const randomHex = (bytes) => [...crypto.getRandomValues(new Uint8Array(bytes))].map((b) => b.toString(16).padStart(2, '0')).join('');
const pub = (d) => ({ id: d.id, name: d.name, color: d.color, host: !!d.host, canPresent: !!d.canPresent });

/** Token bucket. Retorna os tokens restantes após consumir 1 (negativo = estourou). */
function take(rl, key, cap, perSec) {
  const now = Date.now();
  const b = rl[key] || (rl[key] = { t: cap, at: now });
  b.t = Math.min(cap, b.t + ((now - b.at) / 1000) * perSec);
  b.at = now;
  b.t -= 1;
  return b.t;
}

/** Comparação em tempo constante para a chave de anfitrião. */
function safeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}

function freshState() {
  return { hostKey: randomHex(16), presenter: null, settings: { ...DEFAULT_SETTINGS }, chat: [], recording: [] };
}

export class RoomCore {
  constructor(io) {
    this.io = io;
    this.st = null;
  }

  async state() {
    if (!this.st) this.st = (await this.io.load()) || null;
    return this.st;
  }
  async commit() {
    if (!this.st) return;
    this.st.updated = Date.now();
    await this.io.store(this.st);
  }

  all() { return this.io.peers().filter((p) => p.data.id && !p.data.gone); }
  joined() { return this.all().filter((p) => p.data.status === 'joined'); }
  pending() { return this.all().filter((p) => p.data.status === 'pending'); }
  hosts() { return this.joined().filter((p) => p.data.host); }
  find(id) { return this.all().find((p) => p.data.id === id); }
  send(p, msg) { this.io.send(p, msg); }
  sendAll(msg, exceptId = null) {
    for (const p of this.joined()) if (p.data.id !== exceptId) this.io.send(p, msg);
  }
  sendHosts(msg) { for (const p of this.hosts()) this.io.send(p, msg); }
  reject(p, code) {
    this.io.send(p, { t: 'error', code });
    p.data.gone = true;
    this.io.save(p);
    this.io.close(p, 4000, code);
  }

  /** Informação pública mínima para a prévia da tela inicial. */
  async info() {
    const st = await this.state();
    const n = this.joined().length;
    return {
      active: n > 0,
      peers: n,
      live: !!st?.presenter,
      locked: !!st?.settings.locked,
      lobby: !!st?.settings.lobby,
    };
  }

  canPresent(d, st) { return d.host || d.canPresent || st.settings.present === 'all'; }

  async onMessage(peer, raw) {
    if (typeof raw !== 'string' || raw.length > MAX_MSG_BYTES) return;
    if (raw === 'ping') return;
    // Limite geral por conexão: ~60 msg/s sustentado. Abuso contínuo derruba.
    const left = take(peer.rl, 'all', 150, 60);
    if (left < -120) { this.reject(peer, 'flood'); return; }
    if (left < 0) return;

    let msg;
    try { msg = JSON.parse(raw); } catch { return; }
    if (!msg || typeof msg.t !== 'string') return;

    const d = peer.data;
    if (msg.t === 'join') return this.join(peer, msg);
    if (d.status !== 'joined' || d.gone) return;

    const st = await this.state();
    if (!st) return;
    const host = !!d.host;

    switch (msg.t) {
      case 'signal': {
        // Sinalização só entre o apresentador e os demais.
        if (d.id !== st.presenter && msg.to !== st.presenter) return;
        const target = this.find(msg.to);
        if (target?.data.status === 'joined') this.send(target, { t: 'signal', from: d.id, data: msg.data });
        return;
      }

      case 'present': {
        if (!this.canPresent(d, st)) { this.send(peer, { t: 'error', code: 'not-allowed' }); return; }
        st.presenter = d.id;
        await this.commit();
        this.sendAll({ t: 'presenter', id: d.id });
        return;
      }
      case 'unpresent': {
        if (st.presenter !== d.id) return;
        st.presenter = null;
        await this.commit();
        this.sendAll({ t: 'presenter', id: null });
        return;
      }
      case 'request-present': {
        if (this.canPresent(d, st) || take(peer.rl, 'req', 2, 0.1) < 0) return;
        this.sendHosts({ t: 'present-request', peer: pub(d) });
        return;
      }

      // ------- ações do anfitrião -------
      case 'grant': {
        if (!host) return;
        const target = this.find(msg.id);
        if (!target || target.data.status !== 'joined' || target.data.host) return;
        target.data.canPresent = !!msg.allow;
        this.io.save(target);
        this.sendAll({ t: 'peer-updated', peer: pub(target.data) });
        this.send(target, { t: 'grant', allow: !!msg.allow });
        if (!msg.allow && st.presenter === target.data.id) {
          st.presenter = null;
          await this.commit();
          this.sendAll({ t: 'presenter', id: null });
        }
        return;
      }
      case 'stop-presenter': {
        if (!host || !st.presenter) return;
        st.presenter = null;
        await this.commit();
        this.sendAll({ t: 'presenter', id: null });
        return;
      }
      case 'admit': {
        if (!host) return;
        const target = this.find(msg.id);
        if (!target || target.data.status !== 'pending') return;
        this.sendHosts({ t: 'knock-done', id: target.data.id });
        if (msg.allow) await this.admit(target, st);
        else this.reject(target, 'denied');
        return;
      }
      case 'kick': {
        if (!host || msg.id === d.id) return;
        const target = this.find(msg.id);
        if (!target) return;
        this.reject(target, 'kicked');
        await this.leave(target);
        return;
      }
      case 'settings': {
        if (!host || typeof msg.settings !== 'object' || !msg.settings) return;
        const s = msg.settings, cur = st.settings;
        for (const k of ['lobby', 'locked', 'ink', 'reactions', 'chat']) if (typeof s[k] === 'boolean') cur[k] = s[k];
        if (s.present === 'host' || s.present === 'all') cur.present = s.present;
        await this.commit();
        this.sendAll({ t: 'settings', settings: cur, by: d.id });
        // Sala de espera desligada: libera quem estava aguardando.
        if (!cur.lobby) for (const p of this.pending()) { this.sendHosts({ t: 'knock-done', id: p.data.id }); await this.admit(p, st); }
        return;
      }

      // ------- conteúdo -------
      case 'chat': {
        if (!st.settings.chat && !host) return;
        if (take(peer.rl, 'chat', 6, 1) < 0) return;
        const text = clean(msg.text, 600);
        if (!text) return;
        const entry = { t: 'chat', from: d.id, name: d.name, color: d.color, text, ts: Date.now() };
        st.chat.push(entry);
        if (st.chat.length > CHAT_HISTORY) st.chat.splice(0, st.chat.length - CHAT_HISTORY);
        await this.commit();
        this.sendAll(entry);
        return;
      }
      case 'typing': {
        if (!st.settings.chat && !host) return;
        if (take(peer.rl, 'typing', 3, 0.5) < 0) return;
        this.sendAll({ t: 'typing', from: d.id }, d.id);
        return;
      }
      case 'rename': {
        if (take(peer.rl, 'rename', 3, 0.05) < 0) return;
        d.name = clean(msg.name, 24) || d.name;
        if (isColor(msg.color)) d.color = msg.color;
        this.io.save(peer);
        this.sendAll({ t: 'peer-updated', peer: pub(d) });
        return;
      }
      case 'pointer': {
        if (!st.settings.ink && !host) return;
        const out = { t: 'pointer', from: d.id, x: null };
        if (Number.isFinite(msg.x) && Number.isFinite(msg.y)) {
          out.x = msg.x; out.y = msg.y; out.ping = !!msg.ping;
          if (isColor(msg.color)) out.color = msg.color;
        }
        this.sendAll(out, d.id);
        return;
      }
      case 'draw': {
        if (!st.settings.ink && !host) return;
        if (typeof msg.id !== 'string' || !Array.isArray(msg.pts)) return;
        this.sendAll({
          t: 'draw', from: d.id, id: clean(msg.id, 40), keep: !!msg.keep,
          color: isColor(msg.color) ? msg.color : d.color,
          pts: msg.pts.slice(0, 500).filter((p) => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1])).map((p) => [p[0], p[1]]),
        }, d.id);
        return;
      }
      case 'clear': {
        if (!st.settings.ink && !host) return;
        if (take(peer.rl, 'clear', 3, 0.2) < 0) return;
        this.sendAll({ t: 'clear', from: d.id }, d.id);
        return;
      }
      case 'react': {
        if (!st.settings.reactions && !host) return;
        if (take(peer.rl, 'react', 10, 3) < 0) return;
        this.sendAll({ t: 'react', from: d.id, emoji: clean(msg.emoji, 8) }, d.id);
        return;
      }
      case 'recording': {
        const on = !!msg.on;
        const has = st.recording.includes(d.id);
        if (on === has) return;
        st.recording = on ? [...st.recording, d.id] : st.recording.filter((x) => x !== d.id);
        await this.commit();
        this.sendAll({ t: 'recording', id: d.id, on });
        return;
      }
      default:
        return;
    }
  }

  async join(peer, msg) {
    const d = peer.data;
    if (d.id) return;
    if (take(peer.rl, 'join', 1, 0.01) < 0) return;
    if (this.all().length >= this.io.maxPeers) { this.reject(peer, 'room-full'); return; }

    d.id = randomHex(4);
    d.name = clean(msg.name, 24) || 'Anônimo';
    d.color = isColor(msg.color) ? msg.color : '#c8ff3d';
    d.joinedAt = Date.now();
    d.host = false;
    d.canPresent = false;

    const others = this.joined().filter((p) => p.data.id !== d.id);
    let st = await this.state();
    const keyOk = !!st && safeEqual(msg.key, st.hostKey);
    // Estado recente sem ninguém conectado = queda geral (ex.: deploy). Preserva
    // tranca/sala de espera em vez de recriar a sala aberta.
    const recent = !!st && Date.now() - (st.updated || 0) < RECONNECT_GRACE_MS;

    if (!others.length && recent) {
      st.presenter = null;
      st.recording = [];
      if (keyOk) d.host = true;
      else if (st.settings.locked) { this.reject(peer, 'locked'); return; }
      else if (st.settings.lobby) {
        d.status = 'pending';
        this.io.save(peer);
        this.send(peer, { t: 'waiting' });
        return;
      } else d.host = true;
    } else if (!others.length || !st) {
      // Sala nova (ou abandonada): quem chega vira anfitrião. Mantém a chave se for o criador voltando.
      const keep = keyOk ? st.hostKey : null;
      st = this.st = freshState();
      if (keep) st.hostKey = keep;
      d.host = true;
    } else if (keyOk) {
      d.host = true; // anfitrião reconectando
    } else if (st.settings.locked) {
      this.reject(peer, 'locked');
      return;
    } else if (st.settings.lobby) {
      d.status = 'pending';
      this.io.save(peer);
      this.send(peer, { t: 'waiting' });
      this.sendHosts({ t: 'knock', peer: pub(d) });
      return;
    }
    await this.admit(peer, st);
  }

  async admit(peer, st) {
    const d = peer.data;
    d.status = 'joined';
    if (d.host) d.canPresent = true;
    this.io.save(peer);
    await this.commit();
    this.send(peer, {
      t: 'welcome',
      id: d.id,
      room: this.io.room,
      you: pub(d),
      hostKey: d.host ? st.hostKey : undefined,
      peers: this.joined().filter((p) => p.data.id !== d.id).map((p) => pub(p.data)),
      presenter: st.presenter,
      settings: st.settings,
      chat: st.chat,
      recording: st.recording,
      iceServers: await this.io.ice(),
    });
    this.sendAll({ t: 'peer-joined', peer: pub(d) }, d.id);
    if (d.host) for (const p of this.pending()) this.send(peer, { t: 'knock', peer: pub(p.data) });
  }

  async onClose(peer) { await this.leave(peer); }

  async leave(peer) {
    const d = peer.data;
    if (!d.id || d.left) return;
    d.left = true;
    d.gone = true;
    this.io.save(peer);
    const wasJoined = d.status === 'joined';
    if (!wasJoined) { this.sendHosts({ t: 'knock-done', id: d.id }); return; }

    const st = await this.state();
    if (!st) return;
    const rest = this.joined().filter((p) => p.data.id !== d.id);

    if (st.presenter === d.id) { st.presenter = null; this.sendAll({ t: 'presenter', id: null }, d.id); }
    if (st.recording.includes(d.id)) {
      st.recording = st.recording.filter((x) => x !== d.id);
      this.sendAll({ t: 'recording', id: d.id, on: false }, d.id);
    }
    this.sendAll({ t: 'peer-left', id: d.id }, d.id);

    if (!rest.length) {
      for (const p of this.pending()) this.reject(p, 'ended');
      this.st = null;
      await this.io.clear();
      return;
    }

    // Anfitrião saiu: passa para quem está há mais tempo.
    if (d.host && !rest.some((p) => p.data.host)) {
      const next = rest.sort((a, b) => a.data.joinedAt - b.data.joinedAt)[0];
      next.data.host = true;
      next.data.canPresent = true;
      this.io.save(next);
      this.sendAll({ t: 'peer-updated', peer: pub(next.data) });
      this.send(next, { t: 'host-key', key: st.hostKey });
      for (const p of this.pending()) this.send(next, { t: 'knock', peer: pub(p.data) });
    }
    await this.commit();
  }
}

/** Busca credenciais TURN efêmeras no Cloudflare Realtime (se configurado). */
export async function cloudflareTurn(keyId, token, ttl = 4 * 3600) {
  const r = await fetch(`https://rtc.live.cloudflare.com/v1/turn/keys/${keyId}/credentials/generate-ice-servers`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ ttl }),
  });
  if (!r.ok) throw new Error(`TURN ${r.status}`);
  const j = await r.json();
  const list = Array.isArray(j.iceServers) ? j.iceServers : [j.iceServers];
  // Navegadores bloqueiam a porta 53; remove essas URLs.
  return list.map((s) => ({ ...s, urls: [].concat(s.urls).filter((u) => !/:53(\?|$)/.test(u)) })).filter((s) => s.urls.length);
}

export function parseIce(raw, fallback) {
  if (!raw) return fallback;
  try {
    const v = typeof raw === 'string' ? JSON.parse(raw) : raw;
    if (Array.isArray(v)) return v;
  } catch { /* usa padrão */ }
  return fallback;
}

export function originAllowed(origin, host, extra = '') {
  if (!origin) return false;
  let o;
  try { o = new URL(origin); } catch { return false; }
  if (o.host === host) return true;
  return extra.split(',').map((s) => s.trim()).filter(Boolean).some((x) => x === origin || x === o.host);
}
