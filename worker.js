// GSHARE no Cloudflare Workers.
// - Arquivos de public/ servidos pelo binding ASSETS (cabeçalhos em public/_headers).
// - Cada sala é um Durable Object (Room) com WebSocket em hibernação.
// - Regras da sala (anfitrião, permissões, limites) ficam em src/room-core.js.

import { DurableObject } from 'cloudflare:workers';
import { RoomCore, ROOM_RE, cloudflareTurn, parseIce, originAllowed } from './src/room-core.js';

const DEFAULT_ICE = [
  { urls: 'stun:stun.cloudflare.com:3478' },
  { urls: 'stun:stun.l.google.com:19302' },
];

const json = (data, status = 200) => Response.json(data, { status, headers: { 'Cache-Control': 'no-store' } });

/** Limite por IP via binding de rate limiting (se configurado). */
async function limited(env, key) {
  if (!env.LIMITER) return false;
  try { return !(await env.LIMITER.limit({ key })).success; } catch { return false; }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const ip = request.headers.get('CF-Connecting-IP') || 'local';

    if (url.pathname === '/health') return new Response('ok');

    if (url.pathname === '/config.json') {
      // Só STUN aqui. Credenciais TURN vão apenas para quem entrou numa sala.
      return json({ iceServers: parseIce(env.ICE_SERVERS, DEFAULT_ICE).filter((s) => !s.credential), turn: !!env.TURN_KEY_ID });
    }

    if (url.pathname === '/api/room') {
      if (await limited(env, `api:${ip}`)) return json({ error: 'rate-limited' }, 429);
      const code = (url.searchParams.get('code') || '').toLowerCase();
      if (!ROOM_RE.test(code)) return json({ code, active: false, peers: 0 });
      const stub = env.ROOMS.get(env.ROOMS.idFromName(code));
      const info = await stub.fetch(new Request(`https://room/info?room=${code}`)).then((r) => r.json());
      return json({ code, ...info });
    }

    if (url.pathname === '/ws') {
      if (request.headers.get('Upgrade') !== 'websocket') return new Response('Expected WebSocket', { status: 426 });
      if (!originAllowed(request.headers.get('Origin'), url.host, env.ALLOWED_ORIGINS || '')) {
        return new Response('Forbidden origin', { status: 403 });
      }
      if (await limited(env, `ws:${ip}`)) return new Response('Too many requests', { status: 429 });
      const room = (url.searchParams.get('room') || '').toLowerCase();
      if (!ROOM_RE.test(room)) return new Response('Bad room', { status: 400 });
      const stub = env.ROOMS.get(env.ROOMS.idFromName(room));
      return stub.fetch(request);
    }

    if (url.pathname.startsWith('/api/')) return json({ error: 'not-found' }, 404);
    return env.ASSETS.fetch(request);
  },
};

export class Room extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.env = env;
    this.rl = new WeakMap();
    this.iceCache = null;
    this.ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));

    const self = this;
    this.core = new RoomCore({
      get room() { return self.code; },
      maxPeers: Number(env.MAX_PEERS) || 30,
      peers: () => this.ctx.getWebSockets().map((ws) => this.wrap(ws)),
      send: (p, msg) => { try { p.ws.send(JSON.stringify(msg)); } catch { /* fechado */ } },
      save: (p) => { try { p.ws.serializeAttachment(p.data); } catch { /* fechado */ } },
      close: (p, code, reason) => { try { p.ws.close(code, reason); } catch { /* já fechado */ } },
      load: () => this.ctx.storage.get('state'),
      store: (st) => this.ctx.storage.put('state', st),
      clear: () => this.ctx.storage.deleteAll(),
      ice: () => this.ice(),
      // Alarme do DO acorda o objeto mesmo hibernado para finalizar quem não voltou.
      schedule: (ms) => {
        this.ctx.waitUntil((async () => {
          const at = Date.now() + ms;
          const cur = await this.ctx.storage.getAlarm();
          if (!cur || cur > at) await this.ctx.storage.setAlarm(at);
        })());
      },
    });
  }

  async alarm() {
    await this.core.sweep();
  }

  get code() {
    if (!this._code) {
      for (const ws of this.ctx.getWebSockets()) {
        try { const a = ws.deserializeAttachment(); if (a?.room) { this._code = a.room; break; } } catch { /* noop */ }
      }
    }
    return this._code;
  }

  wrap(ws) {
    let data = {};
    try { data = ws.deserializeAttachment() || {}; } catch { /* noop */ }
    if (!this.rl.has(ws)) this.rl.set(ws, {});
    return { ws, data, rl: this.rl.get(ws) };
  }

  async ice() {
    const base = parseIce(this.env.ICE_SERVERS, DEFAULT_ICE);
    if (!this.env.TURN_KEY_ID || !this.env.TURN_KEY_API_TOKEN) return base;
    if (this.iceCache && this.iceCache.exp > Date.now()) return this.iceCache.list;
    try {
      const list = await cloudflareTurn(this.env.TURN_KEY_ID, this.env.TURN_KEY_API_TOKEN);
      this.iceCache = { list, exp: Date.now() + 60 * 60 * 1000 };
      return list;
    } catch (err) {
      console.error('turn', err);
      return base;
    }
  }

  async fetch(request) {
    const url = new URL(request.url);
    if (url.pathname === '/info') return Response.json(await this.core.info());

    const room = (url.searchParams.get('room') || '').toLowerCase();
    this._code = room;
    const { 0: client, 1: server } = new WebSocketPair();
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({ room });
    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(ws, raw) {
    await this.core.onMessage(this.wrap(ws), raw);
  }

  async webSocketClose(ws, code) {
    await this.core.onClose(this.wrap(ws));
    try { ws.close(code === 1005 || code === 1006 ? 1000 : code, 'bye'); } catch { /* já fechado */ }
  }

  async webSocketError(ws) {
    await this.core.onClose(this.wrap(ws));
  }
}
