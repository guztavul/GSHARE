// GSHARE no Cloudflare Workers.
// - Arquivos de public/ servidos pelo binding ASSETS.
// - Cada sala é um Durable Object (Room) que faz a sinalização WebRTC,
//   chat e eventos efêmeros via WebSocket (API de hibernação).

import { DurableObject } from 'cloudflare:workers';

const ROOM_RE = /^[a-z0-9][a-z0-9-]{2,31}$/;
const MAX_MSG_BYTES = 64 * 1024;
const CHAT_HISTORY = 60;
const DEFAULT_ICE = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
];

function iceServers(env) {
  if (!env.ICE_SERVERS) return DEFAULT_ICE;
  try {
    const parsed = typeof env.ICE_SERVERS === 'string' ? JSON.parse(env.ICE_SERVERS) : env.ICE_SERVERS;
    if (Array.isArray(parsed)) return parsed;
  } catch { /* usa padrão */ }
  return DEFAULT_ICE;
}
const maxPeers = (env) => Number(env.MAX_PEERS) || 30;

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === '/config.json') {
      return Response.json(
        { iceServers: iceServers(env), maxPeers: maxPeers(env) },
        { headers: { 'Cache-Control': 'no-store' } },
      );
    }

    if (url.pathname === '/health') return new Response('ok');

    // Prévia da sala (para a tela inicial): existe? quantas pessoas? quem transmite?
    if (url.pathname === '/api/room') {
      const code = (url.searchParams.get('code') || '').toLowerCase();
      if (!ROOM_RE.test(code)) return Response.json({ code, active: false, peers: 0, presenter: null });
      const stub = env.ROOMS.get(env.ROOMS.idFromName(code));
      const info = await stub.fetch(new Request(`https://room/info?room=${code}`)).then((r) => r.json());
      return Response.json({ code, ...info }, { headers: { 'Cache-Control': 'no-store' } });
    }

    if (url.pathname === '/ws') {
      if (request.headers.get('Upgrade') !== 'websocket') {
        return new Response('Expected WebSocket', { status: 426 });
      }
      const room = (url.searchParams.get('room') || '').toLowerCase();
      if (!ROOM_RE.test(room)) return new Response('Bad room', { status: 400 });
      const stub = env.ROOMS.get(env.ROOMS.idFromName(room));
      return stub.fetch(request);
    }

    return env.ASSETS.fetch(request);
  },
};

const clean = (s, max) => String(s ?? '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, max);
const isColor = (c) => typeof c === 'string' && /^#[0-9a-f]{6}$/i.test(c);
const publicPeer = (a) => ({ id: a.id, name: a.name, color: a.color });

export class Room extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.env = env;
    // Responde "ping" sem acordar o objeto (mantém a conexão viva).
    this.ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
  }

  async fetch(request) {
    const url = new URL(request.url);
    if (url.pathname === '/info') {
      const peers = this.peers();
      const presenterId = (await this.ctx.storage.get('presenter')) || null;
      const presenter = peers.find((p) => p.a.id === presenterId)?.a.name ?? null;
      return Response.json({ active: peers.length > 0, peers: peers.length, presenter });
    }
    const room = url.searchParams.get('room').toLowerCase();
    const { 0: client, 1: server } = new WebSocketPair();
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({ room });
    return new Response(null, { status: 101, webSocket: client });
  }

  /** Participantes que já entraram (têm id). */
  peers() {
    const out = [];
    for (const ws of this.ctx.getWebSockets()) {
      let a = null;
      try { a = ws.deserializeAttachment(); } catch { /* fechado */ }
      if (a?.id) out.push({ ws, a });
    }
    return out;
  }

  send(ws, msg) {
    try { ws.send(JSON.stringify(msg)); } catch { /* fechado */ }
  }

  broadcast(msg, exceptId = null) {
    const data = JSON.stringify(msg);
    for (const p of this.peers()) {
      if (p.a.id === exceptId) continue;
      try { p.ws.send(data); } catch { /* fechado */ }
    }
  }

  async webSocketMessage(ws, raw) {
    if (typeof raw !== 'string' || raw.length > MAX_MSG_BYTES) return;
    let msg;
    try { msg = JSON.parse(raw); } catch { return; }
    if (!msg || typeof msg.t !== 'string') return;

    const me = ws.deserializeAttachment() || {};

    if (msg.t === 'join') {
      if (me.id) return;
      if (this.peers().length >= maxPeers(this.env)) {
        this.send(ws, { t: 'error', code: 'room-full' });
        return;
      }
      const peer = {
        room: me.room,
        id: crypto.randomUUID().slice(0, 8),
        name: clean(msg.name, 24) || 'Anônimo',
        color: isColor(msg.color) ? msg.color : '#c8ff3d',
      };
      ws.serializeAttachment(peer);
      const presenter = (await this.ctx.storage.get('presenter')) || null;
      const chat = (await this.ctx.storage.get('chat')) || [];
      this.send(ws, {
        t: 'welcome',
        id: peer.id,
        room: peer.room,
        peers: this.peers().filter((p) => p.a.id !== peer.id).map((p) => publicPeer(p.a)),
        presenter,
        chat,
      });
      this.broadcast({ t: 'peer-joined', peer: publicPeer(peer) }, peer.id);
      return;
    }

    if (!me.id) return;

    switch (msg.t) {
      case 'signal': {
        const target = this.peers().find((p) => p.a.id === msg.to);
        if (target) this.send(target.ws, { t: 'signal', from: me.id, data: msg.data });
        break;
      }
      case 'present': {
        await this.ctx.storage.put('presenter', me.id);
        this.broadcast({ t: 'presenter', id: me.id });
        break;
      }
      case 'unpresent': {
        if ((await this.ctx.storage.get('presenter')) === me.id) {
          await this.ctx.storage.delete('presenter');
          this.broadcast({ t: 'presenter', id: null });
        }
        break;
      }
      case 'chat': {
        const text = clean(msg.text, 600);
        if (!text) break;
        const entry = { t: 'chat', from: me.id, name: me.name, color: me.color, text, ts: Date.now() };
        const chat = (await this.ctx.storage.get('chat')) || [];
        chat.push(entry);
        if (chat.length > CHAT_HISTORY) chat.splice(0, chat.length - CHAT_HISTORY);
        await this.ctx.storage.put('chat', chat);
        this.broadcast(entry);
        break;
      }
      case 'rename': {
        me.name = clean(msg.name, 24) || me.name;
        if (isColor(msg.color)) me.color = msg.color;
        ws.serializeAttachment(me);
        this.broadcast({ t: 'peer-updated', peer: publicPeer(me) });
        break;
      }
      case 'pointer':
      case 'draw':
      case 'clear':
      case 'react':
      case 'typing':
        this.broadcast({ ...msg, from: me.id }, me.id);
        break;
      default:
        break;
    }
  }

  async webSocketClose(ws, code) {
    await this.leave(ws);
    try { ws.close(code === 1005 ? 1000 : code, 'bye'); } catch { /* já fechado */ }
  }

  async webSocketError(ws) {
    await this.leave(ws);
  }

  async leave(ws) {
    let me = null;
    try { me = ws.deserializeAttachment(); } catch { /* noop */ }
    if (!me?.id) return;
    try { ws.serializeAttachment({ room: me.room }); } catch { /* fechado */ }

    if ((await this.ctx.storage.get('presenter')) === me.id) {
      await this.ctx.storage.delete('presenter');
      this.broadcast({ t: 'presenter', id: null }, me.id);
    }
    this.broadcast({ t: 'peer-left', id: me.id }, me.id);

    // Sala vazia: apaga histórico.
    if (!this.peers().some((p) => p.a.id !== me.id)) await this.ctx.storage.deleteAll();
  }
}
