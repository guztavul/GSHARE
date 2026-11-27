// GSHARE — servidor HTTP estático + sinalização WebRTC via WebSocket.
// A mídia (tela/áudio) trafega P2P entre navegadores; o servidor só troca
// mensagens de sinalização, chat, reações, ponteiros e anotações.

import http from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { WebSocketServer } from 'ws';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, 'public');
const PORT = Number(process.env.PORT) || 3000;
const MAX_PEERS_PER_ROOM = Number(process.env.MAX_PEERS) || 30;
const MAX_MSG_BYTES = 64 * 1024;
const CHAT_HISTORY = 60;

const DEFAULT_ICE = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
];

function loadIceServers() {
  if (!process.env.ICE_SERVERS) return DEFAULT_ICE;
  try {
    const parsed = JSON.parse(process.env.ICE_SERVERS);
    if (Array.isArray(parsed)) return parsed;
  } catch {
    console.warn('[gshare] ICE_SERVERS inválido, usando STUN padrão');
  }
  return DEFAULT_ICE;
}
const ICE_SERVERS = loadIceServers();

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.webmanifest': 'application/manifest+json',
};

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Permissions-Policy': 'display-capture=(self), fullscreen=(self), picture-in-picture=(self)',
};

async function serveFile(res, filePath, status = 200) {
  const data = await readFile(filePath);
  const ext = path.extname(filePath).toLowerCase();
  res.writeHead(status, {
    'Content-Type': MIME[ext] || 'application/octet-stream',
    'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=3600',
    ...SECURITY_HEADERS,
  });
  res.end(data);
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    const pathname = decodeURIComponent(url.pathname);

    if (pathname === '/config.json') {
      res.writeHead(200, { 'Content-Type': MIME['.json'], 'Cache-Control': 'no-store', ...SECURITY_HEADERS });
      res.end(JSON.stringify({ iceServers: ICE_SERVERS, maxPeers: MAX_PEERS_PER_ROOM }));
      return;
    }

    // Prévia da sala (para a tela inicial): existe? quantas pessoas? quem transmite?
    if (pathname === '/api/room') {
      const code = clean(url.searchParams.get('code'), 32).toLowerCase();
      const room = ROOM_RE.test(code) ? rooms.get(code) : null;
      const presenter = room?.presenter ? room.peers.get(room.presenter)?.name ?? null : null;
      res.writeHead(200, { 'Content-Type': MIME['.json'], 'Cache-Control': 'no-store', ...SECURITY_HEADERS });
      res.end(JSON.stringify({ code, active: !!room?.peers.size, peers: room?.peers.size || 0, presenter }));
      return;
    }

    if (pathname === '/health') {
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      res.end(`ok rooms=${rooms.size}`);
      return;
    }

    // SPA: /r/<sala> sempre entrega o index.
    if (pathname === '/' || pathname.startsWith('/r/')) {
      await serveFile(res, path.join(PUBLIC_DIR, 'index.html'));
      return;
    }

    const filePath = path.normalize(path.join(PUBLIC_DIR, pathname));
    if (!filePath.startsWith(PUBLIC_DIR + path.sep)) {
      res.writeHead(403).end();
      return;
    }
    const info = await stat(filePath).catch(() => null);
    if (!info || !info.isFile()) {
      await serveFile(res, path.join(PUBLIC_DIR, 'index.html'), 404);
      return;
    }
    await serveFile(res, filePath);
  } catch (err) {
    console.error('[gshare] http', err);
    if (!res.headersSent) res.writeHead(500);
    res.end();
  }
});

// ---------------------------------------------------------------------------
// Salas
// ---------------------------------------------------------------------------

/** @type {Map<string, {peers: Map<string, Peer>, presenter: string|null, chat: object[]}>} */
const rooms = new Map();
const ROOM_RE = /^[a-z0-9][a-z0-9-]{2,31}$/;

/**
 * @typedef {{ id: string, ws: import('ws').WebSocket, name: string, color: string, room: string, alive: boolean }} Peer
 */

const clean = (s, max) => String(s ?? '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, max);
const isColor = (c) => typeof c === 'string' && /^#[0-9a-f]{6}$/i.test(c);
const publicPeer = (p) => ({ id: p.id, name: p.name, color: p.color });

function send(ws, msg) {
  if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(msg));
}

function broadcast(room, msg, exceptId = null) {
  const data = JSON.stringify(msg);
  for (const peer of room.peers.values()) {
    if (peer.id !== exceptId && peer.ws.readyState === peer.ws.OPEN) peer.ws.send(data);
  }
}

function leave(peer) {
  const room = rooms.get(peer.room);
  if (!room || !room.peers.has(peer.id)) return;
  room.peers.delete(peer.id);
  if (room.presenter === peer.id) {
    room.presenter = null;
    broadcast(room, { t: 'presenter', id: null });
  }
  broadcast(room, { t: 'peer-left', id: peer.id });
  if (room.peers.size === 0) rooms.delete(peer.room);
}

const wss = new WebSocketServer({ server, path: '/ws', maxPayload: MAX_MSG_BYTES });

wss.on('connection', (ws) => {
  /** @type {Peer|null} */
  let peer = null;

  ws.on('pong', () => { if (peer) peer.alive = true; });

  ws.on('message', (raw) => {
    let msg;
    try { msg = JSON.parse(raw); } catch { return; }
    if (!msg || typeof msg.t !== 'string') return;

    if (msg.t === 'join') {
      if (peer) return;
      const code = clean(msg.room, 32).toLowerCase();
      if (!ROOM_RE.test(code)) return send(ws, { t: 'error', code: 'bad-room' });
      let room = rooms.get(code);
      if (!room) {
        room = { peers: new Map(), presenter: null, chat: [] };
        rooms.set(code, room);
      }
      if (room.peers.size >= MAX_PEERS_PER_ROOM) return send(ws, { t: 'error', code: 'room-full' });

      peer = {
        id: randomUUID().slice(0, 8),
        ws,
        name: clean(msg.name, 24) || 'Anônimo',
        color: isColor(msg.color) ? msg.color : '#c8ff3d',
        room: code,
        alive: true,
      };
      room.peers.set(peer.id, peer);
      send(ws, {
        t: 'welcome',
        id: peer.id,
        room: code,
        peers: [...room.peers.values()].filter((p) => p.id !== peer.id).map(publicPeer),
        presenter: room.presenter,
        chat: room.chat,
      });
      broadcast(room, { t: 'peer-joined', peer: publicPeer(peer) }, peer.id);
      return;
    }

    if (!peer) return;
    const room = rooms.get(peer.room);
    if (!room) return;

    switch (msg.t) {
      case 'signal': {
        const target = room.peers.get(msg.to);
        if (target) send(target.ws, { t: 'signal', from: peer.id, data: msg.data });
        break;
      }
      case 'present': {
        room.presenter = peer.id;
        broadcast(room, { t: 'presenter', id: peer.id });
        break;
      }
      case 'unpresent': {
        if (room.presenter === peer.id) {
          room.presenter = null;
          broadcast(room, { t: 'presenter', id: null });
        }
        break;
      }
      case 'chat': {
        const text = clean(msg.text, 600);
        if (!text) break;
        const entry = { t: 'chat', from: peer.id, name: peer.name, color: peer.color, text, ts: Date.now() };
        room.chat.push(entry);
        if (room.chat.length > CHAT_HISTORY) room.chat.shift();
        broadcast(room, entry);
        break;
      }
      case 'rename': {
        peer.name = clean(msg.name, 24) || peer.name;
        if (isColor(msg.color)) peer.color = msg.color;
        broadcast(room, { t: 'peer-updated', peer: publicPeer(peer) });
        break;
      }
      // Mensagens efêmeras de interação: repassadas sem guardar estado.
      case 'pointer':
      case 'draw':
      case 'clear':
      case 'react':
      case 'typing': {
        broadcast(room, { ...msg, from: peer.id }, peer.id);
        break;
      }
      default:
        break;
    }
  });

  ws.on('close', () => { if (peer) leave(peer); });
  ws.on('error', () => { if (peer) leave(peer); });
});

// Derruba conexões mortas a cada 25s.
const heartbeat = setInterval(() => {
  for (const room of rooms.values()) {
    for (const peer of room.peers.values()) {
      if (!peer.alive) { peer.ws.terminate(); leave(peer); continue; }
      peer.alive = false;
      try { peer.ws.ping(); } catch { /* noop */ }
    }
  }
}, 25_000);
wss.on('close', () => clearInterval(heartbeat));

server.listen(PORT, () => {
  console.log(`[gshare] rodando em http://localhost:${PORT}`);
});
