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
//   schedule(ms)      chama core.sweep() depois de `ms`

export const ROOM_RE = /^[a-z0-9][a-z0-9-]{2,31}$/;
export const MAX_MSG_BYTES = 64 * 1024;
const CHAT_HISTORY = 60;
const BOARD_MAX_POINTS = 6000; // limite do quadro branco persistido (tamanho do estado)
const BOARD_MAX_ITEMS = 800;
const RECONNECT_GRACE_MS = 5 * 60 * 1000; // estado da sala sobrevive a quedas gerais (deploy)
export const AWAY_GRACE_MS = 20 * 1000;    // quem cai tem 20s para voltar sem "sair" da sala

export const DEFAULT_SETTINGS = Object.freeze({
  lobby: true,      // sala de espera: anfitrião aprova cada entrada (padrão: ligado)
  locked: false,    // ninguém novo entra
  present: 'host',  // 'host' = só anfitrião e quem ele liberar; 'all' = todos
  ink: true,        // tinta e ponteiro dos participantes
  reactions: true,
  chat: true,
  voice: true,      // participantes podem usar microfone/câmera
  accent: 'lime',   // cor de destaque da sala
  watermark: false, // nome de cada espectador sobre a tela (contra vazamento)
});
export const ACCENTS = ['lime', 'cyan', 'pink', 'orange'];

export const clean = (s, max) => String(s ?? '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, max);
const isColor = (c) => typeof c === 'string' && /^#[0-9a-f]{6}$/i.test(c);
const randomHex = (bytes) => [...crypto.getRandomValues(new Uint8Array(bytes))].map((b) => b.toString(16).padStart(2, '0')).join('');
const pub = (d) => ({ id: d.id, name: d.name, color: d.color, host: !!d.host, canPresent: !!d.canPresent, mic: !!d.mic, cam: !!d.cam, hand: !!d.hand });
const num = (v, lo = 0, hi = 1) => Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : null;
const pt = (p) => (Array.isArray(p) && num(p[0], -1, 2) !== null && num(p[1], -1, 2) !== null ? [num(p[0], -1, 2), num(p[1], -1, 2)] : null);

/** Token bucket. Retorna os tokens restantes após consumir 1 (negativo = estourou). */
function take(rl, key, cap, perSec) {
  const now = Date.now();
  const b = rl[key] || (rl[key] = { t: cap, at: now });
  b.t = Math.min(cap, b.t + ((now - b.at) / 1000) * perSec);
  b.at = now;
  b.t -= 1;
  return b.t;
}

/** Comparação em tempo constante para chaves/tokens. */
function safeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}

function freshState() {
  return {
    hostKey: randomHex(16), presenter: null, settings: { ...DEFAULT_SETTINGS }, chat: [], recording: [],
    sessions: {}, // id -> { token, name, color, host, canPresent, joinedAt } (retomada após queda)
    away: {},     // id -> timestamp da queda
    paused: false, spot: null, hands: [], poll: null,
    boardOn: false, board: [], // quadro branco: [{k:'d', id, color, pts}] | [{k:'s', ...forma}]
  };
}
function upgrade(st) {
  if (!st) return st;
  st.sessions ||= {};
  st.away ||= {};
  st.recording ||= [];
  st.hands ||= [];
  st.settings = { ...DEFAULT_SETTINGS, ...st.settings };
  if (st.poll === undefined) st.poll = null;
  if (st.spot === undefined) st.spot = null;
  st.paused = !!st.paused;
  st.board ||= [];
  st.boardOn = !!st.boardOn;
  return st;
}

export class RoomCore {
  constructor(io) {
    this.io = io;
    this.st = null;
  }

  async state() {
    if (!this.st) this.st = upgrade((await this.io.load()) || null);
    return this.st;
  }
  async commit() {
    if (!this.st) return;
    this.st.updated = Date.now();
    await this.io.store(this.st);
  }

  all() { return this.io.peers().filter((p) => p.data.id && !p.data.gone && !p.data.left); }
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
  /** Atualiza o registro de retomada de um participante. */
  touch(st, d) {
    const s = st.sessions[d.id];
    if (s) Object.assign(s, { name: d.name, color: d.color, host: !!d.host, canPresent: !!d.canPresent });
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
  canTalk(d, st) { return d.host || st.settings.voice; }

  pollPublic(st) {
    const p = st.poll;
    if (!p) return null;
    const counts = p.opts.map(() => 0);
    for (const v of Object.values(p.votes)) if (counts[v] !== undefined) counts[v]++;
    return { id: p.id, q: p.q, opts: p.opts, counts, open: p.open, by: p.by };
  }
  sendHands(st) { this.sendAll({ t: 'hands', list: st.hands }); }

  /** Quadro branco: guarda traços/formas para quem entrar depois (com limite). */
  boardAdd(st, item) {
    const b = st.board;
    if (item.k === 'd') {
      let cur = b.find((x) => x.k === 'd' && x.id === item.id);
      if (!cur) { cur = { k: 'd', id: item.id, color: item.color, pts: [] }; b.push(cur); }
      for (const p of item.pts) cur.pts.push([Math.round(p[0] * 1000) / 1000, Math.round(p[1] * 1000) / 1000]);
    } else {
      b.push(item);
    }
    let total = b.reduce((n, x) => n + (x.pts ? x.pts.length : 2), 0);
    while ((total > BOARD_MAX_POINTS || b.length > BOARD_MAX_ITEMS) && b.length > 1) {
      const old = b.shift();
      total -= old.pts ? old.pts.length : 2;
    }
  }

  async setPresenter(st, id) {
    if (st.presenter === id) return;
    st.presenter = id;
    st.paused = false;
    st.spot = null;
    await this.commit();
    this.sendAll({ t: 'presenter', id });
    if (!id && st.boardOn) this.sendAll({ t: 'board', on: true, items: st.board });
  }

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
      case 'bye': {
        // Saída intencional: sem período de tolerância.
        await this.leave(peer);
        this.io.close(peer, 1000, 'bye');
        return;
      }
      case 'signal': {
        // Sinalização só entre o apresentador e os demais.
        if (d.id !== st.presenter && msg.to !== st.presenter) return;
        const target = this.find(msg.to);
        if (target?.data.status === 'joined') this.send(target, { t: 'signal', from: d.id, data: msg.data });
        return;
      }

      case 'present': {
        if (!this.canPresent(d, st)) { this.send(peer, { t: 'error', code: 'not-allowed' }); return; }
        await this.setPresenter(st, d.id);
        return;
      }
      case 'unpresent': {
        if (st.presenter !== d.id) return;
        await this.setPresenter(st, null);
        return;
      }
      case 'request-present': {
        if (this.canPresent(d, st) || take(peer.rl, 'req', 2, 0.1) < 0) return;
        this.sendHosts({ t: 'present-request', peer: pub(d) });
        return;
      }

      // ------- voz/câmera/arquivos: sinalização entre quaisquer participantes -------
      case 'talk': {
        const target = this.find(msg.to);
        if (!target || target.data.status !== 'joined' || target.data.id === d.id) return;
        if (msg.file ? (!st.settings.chat && !host) : (!this.canTalk(d, st) && !this.canTalk(target.data, st))) return;
        if (take(peer.rl, 'talk', 200, 50) < 0) return;
        this.send(target, { t: 'talk', from: d.id, data: msg.data });
        return;
      }
      case 'media': {
        d.mic = !!msg.mic && this.canTalk(d, st);
        d.cam = !!msg.cam && this.canTalk(d, st);
        this.io.save(peer);
        this.sendAll({ t: 'peer-updated', peer: pub(d) });
        return;
      }
      case 'file-offer': {
        if (!st.settings.chat && !host) return;
        if (take(peer.rl, 'file', 5, 0.2) < 0) return;
        const size = Number(msg.size);
        if (!Number.isFinite(size) || size <= 0 || size > 512 * 1024 * 1024) return;
        this.sendAll({
          t: 'file-offer', from: d.id, name: d.name, color: d.color, ts: Date.now(),
          fid: clean(msg.fid, 24), file: clean(msg.file, 120), size, mime: clean(msg.mime, 80),
        });
        return;
      }

      // ------- apresentação -------
      case 'paused': {
        if (st.presenter !== d.id) return;
        st.paused = !!msg.on;
        await this.commit();
        this.sendAll({ t: 'paused', on: st.paused }, d.id);
        return;
      }
      case 'spot': {
        if (st.presenter !== d.id) return;
        const r = msg.rect;
        st.spot = r && [r.x, r.y, r.w, r.h].every((v) => Number.isFinite(v))
          ? { x: num(r.x), y: num(r.y), w: num(r.w, 0.02), h: num(r.h, 0.02) } : null;
        await this.commit();
        this.sendAll({ t: 'spot', rect: st.spot }, d.id);
        return;
      }
      case 'gaze': {
        // Posição do mouse dos espectadores para o mapa de atenção (anônima, só para o apresentador).
        if (!st.presenter || st.presenter === d.id || msg.off) return;
        if (take(peer.rl, 'gaze', 6, 5) < 0) return;
        const x = num(msg.x), y = num(msg.y);
        if (x === null || y === null) return;
        const target = this.find(st.presenter);
        if (target) this.send(target, { t: 'gaze', x, y });
        return;
      }

      // ------- mão levantada e enquetes -------
      case 'hand': {
        if (take(peer.rl, 'hand', 4, 0.5) < 0) return;
        const up = !!msg.up;
        st.hands = st.hands.filter((x) => x !== d.id);
        if (up) st.hands.push(d.id);
        d.hand = up;
        this.io.save(peer);
        await this.commit();
        this.sendHands(st);
        return;
      }
      case 'lower-hand': {
        if (!host && st.presenter !== d.id) return;
        st.hands = st.hands.filter((x) => x !== msg.id);
        const target = this.find(msg.id);
        if (target) { target.data.hand = false; this.io.save(target); }
        await this.commit();
        this.sendHands(st);
        return;
      }
      case 'poll-create': {
        if (!host && st.presenter !== d.id) return;
        const q = clean(msg.q, 140);
        const opts = (Array.isArray(msg.opts) ? msg.opts : []).map((o) => clean(o, 60)).filter(Boolean).slice(0, 6);
        if (!q || opts.length < 2) return;
        st.poll = { id: randomHex(4), q, opts, votes: {}, open: true, by: d.id };
        await this.commit();
        this.sendAll({ t: 'poll', poll: this.pollPublic(st) });
        return;
      }
      case 'vote': {
        const p = st.poll;
        if (!p || !p.open || msg.pollId !== p.id) return;
        const o = Number(msg.option);
        if (!Number.isInteger(o) || o < 0 || o >= p.opts.length) return;
        if (take(peer.rl, 'vote', 5, 1) < 0) return;
        p.votes[d.id] = o;
        await this.commit();
        this.sendAll({ t: 'poll', poll: this.pollPublic(st) });
        return;
      }
      case 'poll-close': {
        if (!st.poll || (!host && st.poll.by !== d.id)) return;
        if (msg.clear) st.poll = null; else st.poll.open = false;
        await this.commit();
        this.sendAll({ t: 'poll', poll: this.pollPublic(st) });
        return;
      }
      case 'moment': {
        if (take(peer.rl, 'moment', 6, 0.2) < 0) return;
        this.sendAll({ t: 'moment', from: d.id, name: d.name, color: d.color, ts: Date.now(), label: clean(msg.label, 80) });
        return;
      }
      case 'board': {
        if (!host && !this.canPresent(d, st)) return;
        if (take(peer.rl, 'board', 4, 0.5) < 0) return;
        st.boardOn = !!msg.on;
        await this.commit();
        this.sendAll({ t: 'board', on: st.boardOn, by: d.id, items: st.boardOn ? st.board : undefined });
        return;
      }
      case 'admit-all': {
        if (!host) return;
        for (const p of this.pending()) { this.sendHosts({ t: 'knock-done', id: p.data.id }); await this.admit(p, st); }
        return;
      }

      // ------- ações do anfitrião -------
      case 'grant': {
        if (!host) return;
        const target = this.find(msg.id);
        if (!target || target.data.status !== 'joined' || target.data.host) return;
        target.data.canPresent = !!msg.allow;
        this.io.save(target);
        this.touch(st, target.data);
        this.sendAll({ t: 'peer-updated', peer: pub(target.data) });
        this.send(target, { t: 'grant', allow: !!msg.allow });
        if (!msg.allow && st.presenter === target.data.id) await this.setPresenter(st, null);
        else await this.commit();
        return;
      }
      case 'stop-presenter': {
        if (!host || !st.presenter) return;
        await this.setPresenter(st, null);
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
        if (target) {
          this.reject(target, 'kicked');
          await this.leave(target);
        } else if (st.sessions[msg.id]) {
          await this.finalize(msg.id); // estava ausente (caiu): remove de vez
        }
        return;
      }
      case 'settings': {
        if (!host || typeof msg.settings !== 'object' || !msg.settings) return;
        const s = msg.settings, cur = st.settings;
        for (const k of ['lobby', 'locked', 'ink', 'reactions', 'chat', 'voice', 'watermark']) if (typeof s[k] === 'boolean') cur[k] = s[k];
        if (s.present === 'host' || s.present === 'all') cur.present = s.present;
        if (ACCENTS.includes(s.accent)) cur.accent = s.accent;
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
        this.touch(st, d);
        await this.commit();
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
        const out = {
          t: 'draw', from: d.id, id: clean(msg.id, 40), keep: !!msg.keep || st.boardOn,
          color: isColor(msg.color) ? msg.color : d.color,
          pts: msg.pts.slice(0, 500).map(pt).filter(Boolean),
        };
        this.sendAll(out, d.id);
        if (st.boardOn && !st.presenter) { this.boardAdd(st, { k: 'd', id: out.id, color: out.color, pts: out.pts }); await this.commit(); }
        return;
      }
      case 'shape': {
        if (!st.settings.ink && !host) return;
        if (take(peer.rl, 'shape', 10, 3) < 0) return;
        const kinds = ['arrow', 'rect', 'text', 'step'];
        if (!kinds.includes(msg.kind)) return;
        const a = pt(msg.a), b = pt(msg.b);
        if (!a) return;
        const shape = {
          t: 'shape', from: d.id, id: clean(msg.id, 40), kind: msg.kind, a, b,
          text: clean(msg.text, 140), n: Number.isInteger(msg.n) ? Math.min(999, Math.max(0, msg.n)) : undefined,
          color: isColor(msg.color) ? msg.color : d.color,
        };
        this.sendAll(shape, d.id);
        if (st.boardOn && !st.presenter) {
          this.boardAdd(st, { k: 's', id: shape.id, kind: shape.kind, a, b, text: shape.text, n: shape.n, color: shape.color });
          await this.commit();
        }
        return;
      }
      case 'clear': {
        if (!st.settings.ink && !host) return;
        if (take(peer.rl, 'clear', 3, 0.2) < 0) return;
        this.sendAll({ t: 'clear', from: d.id }, d.id);
        if (st.boardOn && st.board.length) { st.board = []; await this.commit(); }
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

  /** Sessões registradas sem conexão viva entram em "ausente" (ex.: após reinício do servidor). */
  reconcile(st) {
    const live = new Set(this.all().map((p) => p.data.id));
    let added = false;
    for (const id of Object.keys(st.sessions)) {
      if (!live.has(id) && !(id in st.away)) { st.away[id] = Date.now(); added = true; }
    }
    if (added || Object.keys(st.away).length) this.io.schedule(AWAY_GRACE_MS + 500);
  }

  async join(peer, msg) {
    const d = peer.data;
    if (d.id) return;
    if (take(peer.rl, 'join', 1, 0.01) < 0) return;
    if (this.all().length >= this.io.maxPeers) { this.reject(peer, 'room-full'); return; }

    let st = await this.state();
    const recent = !!st && Date.now() - (st.updated || 0) < RECONNECT_GRACE_MS;
    const keyOk = !!st && safeEqual(msg.key, st.hostKey);

    // ---- Retomada: mesma pessoa voltando após queda de rede/deploy ----
    const r = msg.resume;
    const sess = recent && r && typeof r.id === 'string' ? st.sessions[r.id] : null;
    if (sess && safeEqual(r.token, sess.token)) {
      for (const old of this.all()) {
        if (old.data.id !== r.id) continue;
        old.data.gone = true;
        old.data.left = true;
        this.io.save(old);
        this.io.close(old, 4001, 'replaced');
      }
      Object.assign(d, {
        id: r.id,
        name: clean(msg.name, 24) || sess.name,
        color: isColor(msg.color) ? msg.color : sess.color,
        joinedAt: sess.joinedAt,
        host: sess.host || keyOk,
        canPresent: sess.canPresent || sess.host || keyOk,
        token: sess.token,
      });
      delete st.away[r.id];
      this.reconcile(st);
      await this.admit(peer, st, true);
      return;
    }

    d.id = randomHex(4);
    d.name = clean(msg.name, 24) || 'Anônimo';
    d.color = isColor(msg.color) ? msg.color : '#c8ff3d';
    d.joinedAt = Date.now();
    d.host = false;
    d.canPresent = false;

    const others = this.joined().filter((p) => p.data.id !== d.id);

    if (!others.length && recent) {
      // Sala com estado recente mas ninguém conectado: queda geral. Preserva tranca/espera.
      this.reconcile(st);
      const anyAway = Object.keys(st.away).length > 0;
      if (!anyAway) { st.presenter = null; st.recording = []; }
      if (keyOk) d.host = true;
      else if (st.settings.locked) { this.reject(peer, 'locked'); return; }
      else if (st.settings.lobby) {
        d.status = 'pending';
        this.io.save(peer);
        this.send(peer, { t: 'waiting' });
        return;
      } else d.host = !Object.values(st.sessions).some((s) => s.host);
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

  async admit(peer, st, resumed = false) {
    const d = peer.data;
    d.status = 'joined';
    if (d.host) d.canPresent = true;
    d.token ||= randomHex(16);
    st.sessions[d.id] = { token: d.token, name: d.name, color: d.color, host: !!d.host, canPresent: !!d.canPresent, joinedAt: d.joinedAt };
    this.io.save(peer);
    await this.commit();
    const liveIds = new Set(this.joined().map((p) => p.data.id));
    this.send(peer, {
      t: 'welcome',
      id: d.id,
      room: this.io.room,
      resumed,
      resume: { id: d.id, token: d.token },
      you: pub(d),
      hostKey: d.host ? st.hostKey : undefined,
      peers: this.joined().filter((p) => p.data.id !== d.id).map((p) => pub(p.data)),
      // Quem caiu e ainda pode voltar continua na lista (marcado como ausente).
      away: Object.keys(st.away).filter((id) => id !== d.id && !liveIds.has(id) && st.sessions[id])
        .map((id) => ({ ...pub({ id, ...st.sessions[id] }), away: true })),
      presenter: st.presenter,
      settings: st.settings,
      chat: st.chat,
      recording: st.recording,
      paused: st.paused,
      spot: st.spot,
      hands: st.hands,
      poll: this.pollPublic(st),
      boardOn: st.boardOn,
      board: st.board,
      myVote: st.poll ? st.poll.votes[d.id] : undefined,
      iceServers: await this.io.ice(),
    });
    this.sendAll({ t: 'peer-joined', peer: pub(d), resumed }, d.id);
    if (d.host) for (const p of this.pending()) this.send(peer, { t: 'knock', peer: pub(p.data) });
  }

  /** Conexão caiu: vira "ausente" por AWAY_GRACE_MS antes de sair de fato. */
  async onClose(peer) {
    const d = peer.data;
    if (!d.id || d.left) return;
    if (d.status !== 'joined' || d.gone) { await this.leave(peer); return; }
    d.left = true;
    this.io.save(peer);
    const st = await this.state();
    if (!st) return;
    st.away[d.id] = Date.now();
    await this.commit();
    this.sendAll({ t: 'peer-away', id: d.id }, d.id);
    this.io.schedule(AWAY_GRACE_MS + 500);
  }

  /** Finaliza quem ficou ausente além do período de tolerância. */
  async sweep() {
    const st = await this.state();
    if (!st) return;
    const live = new Set(this.joined().map((p) => p.data.id));
    const now = Date.now();
    for (const [id, at] of Object.entries(st.away)) {
      if (live.has(id)) { delete st.away[id]; continue; }
      if (now - at >= AWAY_GRACE_MS) await this.finalize(id);
    }
    if (this.st && Object.keys(this.st.away).length) this.io.schedule(AWAY_GRACE_MS / 2);
    if (this.st) await this.commit();
  }

  /** Saída imediata (kick, "bye", recusado). Também finaliza quem estava ausente. */
  async leave(peer) {
    const d = peer.data;
    if (!d.id) return;
    const wasAway = d.left && !d.gone;
    if (d.left && !wasAway) return;
    d.left = true;
    d.gone = true;
    this.io.save(peer);
    if (d.status !== 'joined') { this.sendHosts({ t: 'knock-done', id: d.id }); return; }
    await this.finalize(d.id);
  }

  async finalize(id) {
    const st = await this.state();
    if (!st) return;
    const sess = st.sessions[id];
    if (!sess && !(id in st.away)) return;
    delete st.sessions[id];
    delete st.away[id];
    const rest = this.joined().filter((p) => p.data.id !== id);

    if (st.presenter === id) { st.presenter = null; st.paused = false; st.spot = null; this.sendAll({ t: 'presenter', id: null }, id); }
    if (st.hands.includes(id)) { st.hands = st.hands.filter((x) => x !== id); this.sendHands(st); }
    if (st.recording.includes(id)) {
      st.recording = st.recording.filter((x) => x !== id);
      this.sendAll({ t: 'recording', id, on: false }, id);
    }
    this.sendAll({ t: 'peer-left', id }, id);

    if (!rest.length && !Object.keys(st.away).length) {
      for (const p of this.pending()) this.reject(p, 'ended');
      this.st = null;
      await this.io.clear();
      return;
    }

    // Anfitrião saiu: passa para quem está há mais tempo (se nenhum anfitrião ausente pode voltar).
    const hostMayReturn = Object.keys(st.away).some((a) => st.sessions[a]?.host);
    if (sess?.host && rest.length && !rest.some((p) => p.data.host) && !hostMayReturn) {
      const next = rest.sort((a, b) => a.data.joinedAt - b.data.joinedAt)[0];
      next.data.host = true;
      next.data.canPresent = true;
      this.io.save(next);
      this.touch(st, next.data);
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
