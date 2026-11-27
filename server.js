// GSHARE — servidor Node (alternativa ao Cloudflare Worker).
// HTTP estático + WebSocket (/ws). Regras da sala ficam em src/room-core.js.

import http from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { RoomCore, ROOM_RE, MAX_MSG_BYTES, clean, cloudflareTurn, parseIce, originAllowed } from './src/room-core.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, 'public');
const PORT = Number(process.env.PORT) || 3000;
const MAX_PEERS = Number(process.env.MAX_PEERS) || 30;
const ALLOWED_ORIGINS = process.env.ALLOWED_ORIGINS || '';
const TRUST_PROXY = process.env.TRUST_PROXY === '1';

const DEFAULT_ICE = [
  { urls: 'stun:stun.cloudflare.com:3478' },
  { urls: 'stun:stun.l.google.com:19302' },
];
const BASE_ICE = parseIce(process.env.ICE_SERVERS, DEFAULT_ICE);

let iceCache = null;
async function iceServers() {
  const { TURN_KEY_ID, TURN_KEY_API_TOKEN } = process.env;
  if (!TURN_KEY_ID || !TURN_KEY_API_TOKEN) return BASE_ICE;
  if (iceCache && iceCache.exp > Date.now()) return iceCache.list;
  try {
    const list = await cloudflareTurn(TURN_KEY_ID, TURN_KEY_API_TOKEN);
    iceCache = { list, exp: Date.now() + 60 * 60 * 1000 };
    return list;
  } catch (err) {
    console.error('[gshare] turn', err.message);
    return BASE_ICE;
  }
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.webmanifest': 'application/manifest+json',
};

// Mesmos cabeçalhos de public/_headers (usado no Cloudflare).
const SECURITY_HEADERS = {
  'Content-Security-Policy': "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'; object-src 'none'",
  'Strict-Transport-Security': 'max-age=31536000; includeSubDomains',
  'X-Frame-Options': 'DENY',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Permissions-Policy': 'display-capture=(self), fullscreen=(self), picture-in-picture=(self), camera=(self), microphone=(self), geolocation=()',
};

// ---------------------------------------------------------------------------
// Limite por IP (prévia de sala e conexões WebSocket)
// ---------------------------------------------------------------------------
const ipHits = new Map();
function clientIp(req) {
  if (TRUST_PROXY) {
    const fwd = req.headers['cf-connecting-ip'] || String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
    if (fwd) return fwd;
  }
  return req.socket.remoteAddress || 'unknown';
}
function limited(key, max = 30, windowMs = 60_000) {
  const now = Date.now();
  const e = ipHits.get(key);
  if (!e || e.reset < now) { ipHits.set(key, { n: 1, reset: now + windowMs }); return false; }
  e.n++;
  return e.n > max;
}
setInterval(() => { const now = Date.now(); for (const [k, v] of ipHits) if (v.reset < now) ipHits.delete(k); }, 60_000).unref();

// ---------------------------------------------------------------------------
// Salas
// ---------------------------------------------------------------------------
/** @type {Map<string, {code:string, sockets:Set<any>, state:any, core:RoomCore}>} */
const rooms = new Map();

function getRoom(code) {
  let room = rooms.get(code);
  if (room) return room;
  room = { code, sockets: new Set(), state: null, core: null };
  room.core = new RoomCore({
    room: code,
    maxPeers: MAX_PEERS,
    peers: () => [...room.sockets],
    send: (p, msg) => { if (p.ws.readyState === p.ws.OPEN) p.ws.send(JSON.stringify(msg)); },
    save: () => {},
    close: (p, c, reason) => { try { p.ws.close(c, reason); } catch { /* noop */ } },
    load: async () => room.state,
    store: async (st) => { room.state = st; },
    clear: async () => { room.state = null; },
    ice: iceServers,
    schedule: (ms) => {
      clearTimeout(room.timer);
      room.timer = setTimeout(async () => {
        await room.core.sweep().catch((e) => console.error('[gshare] sweep', e));
        dropIfEmpty(room);
      }, ms);
      room.timer.unref?.();
    },
  });
  rooms.set(code, room);
  return room;
}

// Só descarta a sala quando não há conexões nem ninguém ausente que possa voltar.
function dropIfEmpty(room) {
  if (room.sockets.size === 0 && !room.state) { clearTimeout(room.timer); rooms.delete(room.code); }
}

// ---------------------------------------------------------------------------
// HTTP
// ---------------------------------------------------------------------------
async function serveFile(res, filePath, status = 200) {
  const data = await readFile(filePath);
  const ext = path.extname(filePath).toLowerCase();
  res.writeHead(status, {
    'Content-Type': MIME[ext] || 'application/octet-stream',
    'Cache-Control': ext === '.html' || filePath.endsWith('sw.js') ? 'no-cache' : 'public, max-age=300',
    ...SECURITY_HEADERS,
  });
  res.end(data);
}

function sendJson(res, data, status = 200) {
  res.writeHead(status, { 'Content-Type': MIME['.json'], 'Cache-Control': 'no-store', ...SECURITY_HEADERS });
  res.end(JSON.stringify(data));
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    const pathname = decodeURIComponent(url.pathname);

    if (pathname === '/health') { res.writeHead(200, { 'Content-Type': 'text/plain' }); res.end('ok'); return; }

    if (pathname === '/config.json') {
      sendJson(res, { iceServers: BASE_ICE.filter((s) => !s.credential), turn: !!process.env.TURN_KEY_ID });
      return;
    }

    if (pathname === '/api/room') {
      if (limited(`api:${clientIp(req)}`)) { sendJson(res, { error: 'rate-limited' }, 429); return; }
      const code = clean(url.searchParams.get('code'), 32).toLowerCase();
      const room = ROOM_RE.test(code) ? rooms.get(code) : null;
      const info = room ? await room.core.info() : { active: false, peers: 0 };
      sendJson(res, { code, ...info });
      return;
    }

    if (pathname === '/' || pathname.startsWith('/r/')) { await serveFile(res, path.join(PUBLIC_DIR, 'index.html')); return; }

    const filePath = path.normalize(path.join(PUBLIC_DIR, pathname));
    if (!filePath.startsWith(PUBLIC_DIR + path.sep) || path.basename(filePath).startsWith('_')) {
      res.writeHead(404).end();
      return;
    }
    const info = await stat(filePath).catch(() => null);
    if (!info || !info.isFile()) { await serveFile(res, path.join(PUBLIC_DIR, 'index.html'), 404); return; }
    await serveFile(res, filePath);
  } catch (err) {
    console.error('[gshare] http', err);
    if (!res.headersSent) res.writeHead(500);
    res.end();
  }
});

// ---------------------------------------------------------------------------
// WebSocket
// ---------------------------------------------------------------------------
const wss = new WebSocketServer({
  server,
  path: '/ws',
  maxPayload: MAX_MSG_BYTES,
  verifyClient: ({ origin, req }, done) => {
    if (!originAllowed(origin, req.headers.host, ALLOWED_ORIGINS)) return done(false, 403, 'Forbidden origin');
    if (limited(`ws:${clientIp(req)}`)) return done(false, 429, 'Too many requests');
    const code = (new URL(req.url, 'http://x').searchParams.get('room') || '').toLowerCase();
    if (!ROOM_RE.test(code)) return done(false, 400, 'Bad room');
    done(true);
  },
});

wss.on('connection', (ws, req) => {
  const code = new URL(req.url, 'http://x').searchParams.get('room').toLowerCase();
  const room = getRoom(code);
  const peer = { ws, data: { room: code }, rl: {}, alive: true };
  room.sockets.add(peer);

  ws.on('pong', () => { peer.alive = true; });
  ws.on('message', (raw, isBinary) => {
    if (isBinary) return;
    room.core.onMessage(peer, raw.toString()).catch((e) => console.error('[gshare] msg', e));
  });
  const bye = async () => {
    if (!room.sockets.has(peer)) return;
    await room.core.onClose(peer).catch((e) => console.error('[gshare] close', e));
    room.sockets.delete(peer);
    dropIfEmpty(room);
  };
  ws.on('close', bye);
  ws.on('error', bye);
  ws._gshare = { peer, bye };
});

// Derruba conexões mortas a cada 25s.
setInterval(() => {
  for (const ws of wss.clients) {
    const g = ws._gshare;
    if (!g) continue;
    if (!g.peer.alive) { ws.terminate(); g.bye(); continue; }
    g.peer.alive = false;
    try { ws.ping(); } catch { /* noop */ }
  }
}, 25_000).unref();

server.listen(PORT, () => console.log(`[gshare] rodando em http://localhost:${PORT}`));
