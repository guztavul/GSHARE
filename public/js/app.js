// GSHARE — cliente. Sinalização via WebSocket, mídia via WebRTC (1 apresentador → N espectadores).
import { icons } from './icons.js';
import { startField } from './field.js';
import { createOverlay } from './overlay.js';
import { qrSvg } from './qr.js';
import { createFeatures } from './features.js';
import { createUI } from './ui.js';
import { createExtras } from './extras.js';
import { t, startI18n, getLang, setLang, LANGS } from './i18n.js';

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];

const COLORS = ['#c8ff3d', '#3dd6ff', '#ff6b9d', '#ffb13d', '#a78bfa', '#4dffb8', '#ff7a45', '#f5f5f5'];
const ANIMALS = ['Raposa', 'Lontra', 'Coruja', 'Tucano', 'Panda', 'Lince', 'Polvo', 'Arara', 'Capivara', 'Falcão', 'Orca', 'Jaguar'];
const ADJ = ['Veloz', 'Curiosa', 'Sábia', 'Neon', 'Zen', 'Ágil', 'Calma', 'Lunar', 'Solar', 'Brava'];
const EMOJIS = ['👍', '❤️', '😂', '🔥', '👏', '🤯', '👀', '🎉'];
const ROOM_RE = /^[a-z0-9][a-z0-9-]{2,31}$/;
const CAN_SHARE = !!navigator.mediaDevices?.getDisplayMedia;
const DEFAULT_SETTINGS = { lobby: true, locked: false, present: 'host', ink: true, reactions: true, chat: true, voice: true };
// Emojis do código de verificação (SAS). Mesma lista em todos os clientes.
const SAS = ['🐶', '🐱', '🦊', '🐻', '🐼', '🐨', '🐯', '🦁', '🐮', '🐷', '🐸', '🐵', '🐔', '🐧', '🦉', '🦄',
  '🐝', '🦋', '🐌', '🐞', '🐢', '🐙', '🦀', '🐬', '🐳', '🌵', '🌲', '🌴', '🍀', '🍁', '🍄', '🌻',
  '🌙', '⭐', '🔥', '🌈', '⛄', '🍎', '🍋', '🍉', '🍇', '🍓', '🍒', '🍍', '🥕', '🌽', '🍩', '🍪',
  '🎂', '🍿', '⚽', '🏀', '🎲', '🎸', '🎺', '🚀', '🚲', '⚓', '🔑', '🎈', '🎁', '💎', '🧲', '🧩'];

const QUALITY = {
  auto: { label: 'Automático', sub: 'adaptativo', hint: '', c: { frameRate: 30 }, br: null },
  text: { label: 'Texto nítido', sub: '1080p · 15fps', hint: 'detail', c: { width: { ideal: 1920 }, height: { ideal: 1080 }, frameRate: 15 }, br: 4_000_000 },
  motion: { label: 'Movimento', sub: '720p · 60fps', hint: 'motion', c: { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: 60 }, br: 3_500_000 },
  max: { label: 'Máxima', sub: '1440p · 30fps', hint: 'detail', c: { width: { ideal: 2560 }, height: { ideal: 1440 }, frameRate: 30 }, br: 8_000_000 },
  saver: { label: 'Economia', sub: '540p · 15fps', hint: 'detail', c: { width: { ideal: 960 }, height: { ideal: 540 }, frameRate: 15 }, br: 800_000 },
};

// ---------------------------------------------------------------------------
// Estado
// ---------------------------------------------------------------------------
const state = {
  config: { iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] },
  room: null,
  me: { id: null, name: '', color: COLORS[0], host: false, canPresent: false },
  peers: new Map(),         // id -> {id,name,color}
  presenter: null,          // id do apresentador
  pcs: new Map(),           // peerId -> RTCPeerConnection
  pendingIce: new Map(),    // peerId -> RTCIceCandidateInit[]
  localStream: null,
  remoteStream: null,
  quality: 'auto',
  ws: null,
  wsRetry: 0,
  leaving: false,
  creating: false,
  panelOpen: false,
  panelTab: 'chat',
  unread: 0,
  recorder: null,
  recStart: 0,
  stats: { last: new Map() },
  settings: { ...DEFAULT_SETTINGS },
  waiting: false,
  knocks: new Map(),        // pedidos de entrada (anfitrião)
  presentReqs: new Map(),   // pedidos para transmitir (anfitrião)
  recordingIds: new Set(),
  sas: new Map(),           // peerId -> emojis de verificação
  relay: localStorage.getItem('gshare:relay') === '1',
  turn: false,
  lastChatTs: 0,
};

const hostKeyName = () => 'gshare:host:' + state.room;
const hasTurn = (list) => (list || []).some((s) => [].concat(s.urls).some((u) => /^turns?:/i.test(u)));
const canPresentNow = () => state.me.host || state.me.canPresent || state.settings.present === 'all';
const inkAllowed = () => state.me.host || state.settings.ink;
const reactAllowed = () => state.me.host || state.settings.reactions;
const chatAllowed = () => state.me.host || state.settings.chat;

const el = {
  landing: $('#landing'), room: $('#room'), stage: $('#stage'), video: $('#video'),
  overlay: $('#overlay'), dock: $('#dock'), empty: $('#empty'), popover: $('#popover'),
  chatList: $('#chat-list'), chatInput: $('#chat-input'), toasts: $('#toasts'),
};

let stopField = null;
let overlay = null;
let ui = null;
let extras = null;

// ---------------------------------------------------------------------------
// Util
// ---------------------------------------------------------------------------
const pick = (a) => a[Math.floor(Math.random() * a.length)];
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const initials = (n) => n.split(/\s+/).map((w) => w[0]).join('').slice(0, 2).toUpperCase() || '?';
const isTyping = () => ['INPUT', 'TEXTAREA'].includes(document.activeElement?.tagName) || document.activeElement?.isContentEditable;
const fmtTime = (ms) => { const s = Math.floor(ms / 1000); return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`; };

// Códigos curtos e fáceis de ditar: 6 caracteres sem ambíguos (0/O, 1/I/L), ex.: K7M-2QX.
function randomCode() {
  const A = 'abcdefghjkmnpqrstuvwxyz23456789';
  const buf = crypto.getRandomValues(new Uint8Array(6));
  const s = [...buf].map((b) => A[b % A.length]).join('');
  return s.slice(0, 3) + '-' + s.slice(3);
}
function normalizeCode(v) {
  v = String(v).trim();
  try { const u = new URL(v); const m = u.pathname.match(/^\/r\/([^/]+)/); if (m) v = decodeURIComponent(m[1]); } catch { /* não é URL */ }
  v = v.toLowerCase().replace(/\s+/g, '-').replace(/[^a-z0-9-]/g, '').slice(0, 32);
  if (/^[a-z0-9]{6}$/.test(v)) v = v.slice(0, 3) + '-' + v.slice(3);
  return v;
}
const fmtCode = (c) => String(c || '').toUpperCase();
const roomUrl = (c = state.room) => location.origin + '/r/' + c;

function tilesHTML(code, small = false) {
  const chars = fmtCode(code).split('');
  const long = chars.length > 9;
  const inner = long
    ? '<span style="--i:0">' + esc(fmtCode(code)) + '</span>'
    : chars.map((ch, i) => '<span class="' + (ch === '-' ? 'dash' : '') + '" style="--i:' + i + '">' + esc(ch) + '</span>').join('');
  return '<button type="button" class="tiles ' + (small ? 'small ' : '') + (long ? 'long' : '') + '" data-copy="code" title="Copiar código">' + inner + '</button>';
}

async function copyText(text, msg, btn) {
  try { await navigator.clipboard.writeText(text); }
  catch {
    // Fallback (HTTP sem contexto seguro / permissão negada).
    const ta = Object.assign(document.createElement('textarea'), { value: text });
    ta.style.cssText = 'position:fixed;opacity:0';
    document.body.append(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    if (!ok) { toast(text, 'var(--muted)', 6000); return; }
  }
  toast(msg, state.me.color || 'var(--accent)');
  if (btn) { btn.classList.add('copied'); setTimeout(() => btn.classList.remove('copied'), 900); }
}

// ---------------------------------------------------------------------------
// Salas recentes + prévia da sala
// ---------------------------------------------------------------------------
function getRecent() {
  try { return JSON.parse(localStorage.getItem('gshare:recent') || '[]'); } catch { return []; }
}
function saveRecent(code) {
  const list = [{ code, ts: Date.now() }, ...getRecent().filter((r) => r.code !== code)].slice(0, 5);
  localStorage.setItem('gshare:recent', JSON.stringify(list));
}
function ago(ts) {
  const m = Math.round((Date.now() - ts) / 60000);
  if (m < 1) return 'agora';
  if (m < 60) return m + ' min';
  const hr = Math.round(m / 60);
  return hr < 24 ? hr + ' h' : Math.round(hr / 24) + ' d';
}
function renderRecent() {
  const list = getRecent();
  $('#recent').hidden = !list.length;
  $('#recent-list').innerHTML = list.slice(0, 4).map((r) =>
    '<a class="recent-chip" href="/r/' + esc(r.code) + '" data-link>' + esc(fmtCode(r.code)) + '<small>' + ago(r.ts) + '</small></a>').join('');
}

async function roomInfo(code) {
  try {
    const r = await fetch('/api/room?code=' + encodeURIComponent(code), { cache: 'no-store' });
    return r.ok ? await r.json() : null;
  } catch { return null; }
}
function describeRoom(info, target) {
  target.classList.remove('active', 'live');
  if (!info) { target.innerHTML = ''; return; }
  if (!info.active) {
    target.innerHTML = '<span class="pdot"></span>Sala vazia — ao entrar, você a cria';
    return;
  }
  const n = info.peers === 1 ? '1 pessoa' : info.peers + ' pessoas';
  target.classList.add('active');
  if (info.live) target.classList.add('live');
  const parts = [info.live ? 'Ao vivo' : 'Sala ativa', n];
  if (info.locked) parts.push('trancada pelo anfitrião');
  else if (info.lobby) parts.push('entrada com aprovação');
  target.innerHTML = '<span class="pdot"></span>' + esc(parts.map((p) => t(p)).join(' · '));
}

function toast(text, color = 'var(--accent)', ms = 2600) {
  const t = document.createElement('div');
  t.className = 'toast';
  t.innerHTML = `<span class="tdot" style="background:${color}"></span><span>${esc(text)}</span>`;
  el.toasts.append(t);
  setTimeout(() => { t.classList.add('out'); setTimeout(() => t.remove(), 300); }, ms);
}

function download(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}

// ---------------------------------------------------------------------------
// Roteamento
// ---------------------------------------------------------------------------
function route() {
  const m = location.pathname.match(/^\/r\/([^/]+)\/?$/);
  const code = m ? normalizeCode(decodeURIComponent(m[1])) : null;
  if (code && ROOM_RE.test(code)) showRoom(code);
  else { if (location.pathname !== '/') history.replaceState(null, '', '/'); showLanding(); }
}

function navigate(path) {
  const go = () => {
    if (state.room) leaveRoom();
    history.pushState(null, '', path);
    route();
  };
  if (ui) ui.transition(go); else go();
}

document.addEventListener('click', (e) => {
  const a = e.target.closest('a[data-link]');
  if (!a || e.metaKey || e.ctrlKey) return;
  e.preventDefault();
  $('#join-dialog').close();
  navigate(a.getAttribute('href'));
});
window.addEventListener('popstate', () => { if (state.room) leaveRoom(); route(); });

// ---------------------------------------------------------------------------
// Landing
// ---------------------------------------------------------------------------
function showLanding() {
  el.room.hidden = true;
  el.landing.hidden = false;
  document.title = 'GSHARE — compartilhe sua tela em um clique';
  if (!stopField) stopField = startField($('#field'));
  renderRecent();
}

$('#create-room').addEventListener('click', () => {
  state.creating = true;
  navigate('/r/' + randomCode());
});

let previewTimer = 0;
$('#join-code').addEventListener('input', (e) => {
  const input = e.target;
  // Colou um link? Troca pelo código.
  if (/^https?:\/\//i.test(input.value)) input.value = fmtCode(normalizeCode(input.value));
  clearTimeout(previewTimer);
  const code = normalizeCode(input.value);
  const out = $('#join-preview');
  if (!ROOM_RE.test(code)) { describeRoom(null, out); return; }
  previewTimer = setTimeout(async () => {
    const info = await roomInfo(code);
    if (normalizeCode(input.value) === code) describeRoom(info, out);
  }, 280);
});
$('#join-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const code = normalizeCode($('#join-code').value);
  if (!ROOM_RE.test(code)) { toast('Código inválido — use 3 a 32 letras, números ou hífens', 'var(--danger)'); return; }
  navigate(`/r/${code}`);
});

// Botão magnético
$$('.magnetic').forEach((b) => {
  b.addEventListener('pointermove', (e) => {
    const r = b.getBoundingClientRect();
    const x = e.clientX - r.left - r.width / 2, y = e.clientY - r.top - r.height / 2;
    b.style.transform = `translate(${x * 0.18}px, ${y * 0.25}px)`;
  });
  b.addEventListener('pointerleave', () => { b.style.transform = ''; });
});

window.addEventListener('keydown', (e) => {
  if (!el.landing.hidden && e.key === 'Enter' && !isTyping()) $('#create-room').click();
});

// ---------------------------------------------------------------------------
// Entrada na sala
// ---------------------------------------------------------------------------
function showRoom(code) {
  if (stopField) { stopField(); stopField = null; }
  el.landing.hidden = true;
  el.room.hidden = false;
  state.room = code;
  state.leaving = false;
  $('#room-code-text').textContent = fmtCode(code);
  const creating = state.creating;
  $('#join-created').hidden = !creating;
  $('#join-eyebrow').innerHTML = creating ? '// nova sala criada' : '// entrando em <span id="join-room-name">' + esc(fmtCode(code)) + '</span>';
  $('#join-title').textContent = creating ? 'Sua sala está pronta' : 'Como você quer aparecer?';
  $('#join-tiles').innerHTML = creating ? tilesHTML(code, true) : '';
  $('#join-status').innerHTML = '';
  $('#join-status').className = 'join-preview mono small';
  if (!creating) roomInfo(code).then((info) => { if (state.room === code) describeRoom(info, $('#join-status')); });
  document.title = `${code} · GSHARE`;
  if (!overlay) {
    overlay = createOverlay({
      canvas: el.overlay, video: el.video, stage: el.stage,
      send: (m) => wsSend(m), self: () => state.me,
      board: () => !!extras?.boardVisible(),
      onShape: (kind, a, b, e) => {
        if (kind === 'ocr') {
          const x = Math.max(0, Math.min(a[0], b[0])), y = Math.max(0, Math.min(a[1], b[1]));
          extras.ocr({ x, y, w: Math.min(1 - x, Math.abs(a[0] - b[0])), h: Math.min(1 - y, Math.abs(a[1] - b[1])) });
          return;
        }
        features.onShape(kind, a, b, e);
        if (kind === 'blur' || kind === 'spot') { overlay.setTool('none'); renderDock(); }
      },
    });
  }
  renderAll();

  const saved = JSON.parse(localStorage.getItem('gshare:me') || 'null');
  state.me.name = saved?.name || `${pick(ANIMALS)} ${pick(ADJ)}`;
  state.me.color = saved?.color || pick(COLORS);
  $('#name-input').value = state.me.name;
  $('#color-swatch').style.background = state.me.color;
  $('#join-dialog').showModal();
  setTimeout(() => $('#name-input').select(), 50);
}

$('#color-swatch').addEventListener('click', () => {
  const i = COLORS.indexOf(state.me.color);
  state.me.color = COLORS[(i + 1) % COLORS.length];
  $('#color-swatch').style.background = state.me.color;
});
$('#join-dialog').addEventListener('cancel', (e) => { e.preventDefault(); });
$('#name-form').addEventListener('submit', () => {
  state.me.name = $('#name-input').value.trim().slice(0, 24) || state.me.name;
  localStorage.setItem('gshare:me', JSON.stringify({ name: state.me.name, color: state.me.color }));
  overlay.setColor(state.me.color);
  if (state.creating) copyText(roomUrl(), 'Link de convite copiado — é só colar');
  state.creating = false;
  connect();
});

// ---------------------------------------------------------------------------
// WebSocket
// ---------------------------------------------------------------------------
const resumeKey = () => 'gshare:resume:' + state.room;
let lostToast = 0;

function connect() {
  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  const ws = new WebSocket(`${proto}://${location.host}/ws?room=${encodeURIComponent(state.room)}`);
  state.ws = ws;
  let keepalive = 0;
  ws.onopen = () => {
    let resume = null;
    try { resume = JSON.parse(sessionStorage.getItem(resumeKey()) || 'null'); } catch { /* noop */ }
    ws.send(JSON.stringify({
      t: 'join', room: state.room, name: state.me.name, color: state.me.color,
      key: localStorage.getItem(hostKeyName()) || undefined,
      resume: resume || undefined,
    }));
    // Mantém proxies/CDN sem derrubar a conexão ociosa.
    keepalive = setInterval(() => { if (ws.readyState === 1) ws.send('ping'); }, 25_000);
  };
  ws.onmessage = (e) => { let m; try { m = JSON.parse(e.data); } catch { return; } handle(m); };
  ws.onclose = (e) => {
    clearInterval(keepalive);
    if (state.leaving || state.ws !== ws) return;
    if (e.code === 4001) {
      // Outra aba assumiu esta mesma sessão.
      state.leaving = true;
      sessionStorage.removeItem(resumeKey());
      toast('Esta sala foi aberta em outra aba', 'var(--danger)', 5000);
      navigate('/');
      return;
    }
    // O vídeo é P2P: as conexões continuam vivas enquanto o WebSocket volta
    // (ex.: deploy do servidor). Primeira tentativa é imediata e silenciosa.
    const delay = state.wsRetry === 0 ? 150 : Math.min(8000, 400 * 2 ** state.wsRetry);
    state.wsRetry++;
    clearTimeout(lostToast);
    lostToast = setTimeout(() => toast('Conexão com o servidor perdida — reconectando…', 'var(--danger)'), 2500);
    setTimeout(() => { if (!state.leaving && state.room) connect(); }, delay);
  };
}
function wsSend(m) { if (state.ws?.readyState === 1) state.ws.send(JSON.stringify(m)); }

function handle(m) {
  if (features.onMessage(m)) return;
  switch (m.t) {
    case 'welcome': {
      const wasPresenting = !!state.localStream;
      const wasHost = state.me.host;
      const prevId = state.me.id;
      const sameId = prevId === m.id;
      state.me.id = m.id;
      state.wsRetry = 0;
      clearTimeout(lostToast);
      if (m.resume) sessionStorage.setItem(resumeKey(), JSON.stringify(m.resume));
      state.waiting = false;
      state.me.host = !!m.you?.host;
      state.me.canPresent = !!m.you?.canPresent;
      if (m.hostKey) localStorage.setItem(hostKeyName(), m.hostKey);
      state.settings = { ...DEFAULT_SETTINGS, ...m.settings };
      if (Array.isArray(m.iceServers) && m.iceServers.length) { state.config.iceServers = m.iceServers; state.turn = hasTurn(m.iceServers); }
      state.recordingIds = new Set(m.recording || []);
      renderRecNotice();
      if (state.me.host && !wasHost && m.peers.length) toast('Você é o anfitrião desta sala', state.me.color);
      state.peers = new Map([...(m.away || []), ...m.peers].map((p) => [p.id, p]));
      const prevPresenter = state.presenter;
      if (!sameId) {
        // Sessão nova (não retomada): conexões antigas não valem mais.
        closeAllPcs();
        if (!wasPresenting) detachVideo();
        state.presenter = m.presenter === prevId ? null : m.presenter;
      } else {
        state.presenter = m.presenter;
        if (prevPresenter && prevPresenter !== m.presenter && prevPresenter !== state.me.id) { closePc(prevPresenter); detachVideo(); }
      }
      if (sameId) {
        // Retomada: mantém o histórico local e só acrescenta o que chegou durante a queda.
        m.chat.filter((c) => c.ts > state.lastChatTs).forEach(addChat);
      } else {
        el.chatList.innerHTML = '';
        state.lastChatTs = 0;
        m.chat.forEach(addChat);
        if (!m.chat.length) chatEmpty();
        state.unread = 0;
      }
      if (wasPresenting) {
        if (sameId && m.presenter === state.me.id) syncPresenterPcs();
        else wsSend({ t: 'present' });
      }
      saveRecent(state.room);
      renderAll();
      features.onWelcome(m);
      extras?.setBoard(m.boardOn, m.board);
      ui?.applyAccent(state.settings.accent);
      if (!sameId) ui?.maybeTour();
      break;
    }
    case 'error': {
      if (m.code === 'not-allowed') {
        stopShare(false);
        toast('O anfitrião precisa liberar sua transmissão', 'var(--danger)', 4000);
        break;
      }
      const msgs = {
        'room-full': 'Sala cheia', locked: 'Sala trancada pelo anfitrião', denied: 'O anfitrião recusou sua entrada',
        kicked: 'Você foi removido da sala', ended: 'A sala foi encerrada', flood: 'Desconectado por excesso de mensagens',
      };
      state.leaving = true;
      toast(msgs[m.code] || 'Não foi possível entrar na sala', 'var(--danger)', 5000);
      navigate('/');
      break;
    }
    case 'waiting':
      state.waiting = true;
      renderAll();
      break;
    case 'knock':
      state.knocks.set(m.peer.id, m.peer);
      renderRequests();
      break;
    case 'knock-done':
      state.knocks.delete(m.id);
      renderRequests();
      break;
    case 'present-request':
      state.presentReqs.set(m.peer.id, m.peer);
      renderRequests();
      break;
    case 'grant':
      state.me.canPresent = !!m.allow;
      toast(m.allow ? 'O anfitrião liberou sua transmissão — aperte S' : 'O anfitrião revogou sua transmissão', m.allow ? 'var(--accent)' : 'var(--danger)', 4000);
      renderAll();
      break;
    case 'settings': onSettings(m.settings, m.by); break;
    case 'host-key':
      localStorage.setItem(hostKeyName(), m.key);
      break;
    case 'recording': {
      if (m.on) state.recordingIds.add(m.id); else state.recordingIds.delete(m.id);
      const p = state.peers.get(m.id);
      if (p && m.on) { toast(p.name + ' começou a gravar', 'var(--danger)', 4000); sysChat(p.name + ' começou a gravar'); }
      renderRecNotice();
      break;
    }
    case 'peer-joined': {
      const known = state.peers.has(m.peer.id);
      state.peers.set(m.peer.id, m.peer);
      if (!known && !m.resumed) {
        ui?.sound('join');
        toast(m.peer.name + ' entrou', m.peer.color);
        sysChat(m.peer.name + ' entrou');
      }
      features.onPeerJoined(m.peer);
      // Quem voltou com a conexão de vídeo ainda viva não precisa renegociar.
      if (amPresenter() && state.localStream && !pcHealthy(m.peer.id)) connectTo(m.peer.id);
      renderAll();
      break;
    }
    case 'peer-away': {
      const p = state.peers.get(m.id);
      if (p) { p.away = true; renderPeople(); }
      break;
    }
    case 'peer-left': {
      const p = state.peers.get(m.id);
      state.peers.delete(m.id);
      state.presentReqs.delete(m.id);
      state.recordingIds.delete(m.id);
      features.onPeerLeft(m.id);
      renderRequests();
      renderRecNotice();
      closePc(m.id);
      overlay.removePeer(m.id);
      if (p) { ui?.sound('leave'); toast(`${p.name} saiu`, p.color); sysChat(`${p.name} saiu`); }
      renderAll();
      break;
    }
    case 'peer-updated':
      if (m.peer.id === state.me.id) {
        const becameHost = m.peer.host && !state.me.host;
        state.me.host = m.peer.host;
        state.me.canPresent = m.peer.canPresent;
        if (becameHost) toast('Você agora é o anfitrião da sala', state.me.color, 4000);
      } else {
        state.peers.set(m.peer.id, m.peer);
        if (!m.peer.canPresent) state.presentReqs.delete(m.peer.id);
      }
      renderAll();
      renderRequests();
      break;
    case 'presenter': onPresenter(m.id); break;
    case 'signal': onSignal(m.from, m.data); break;
    case 'chat': addChat(m); break;
    case 'typing': showTyping(m.from); break;
    case 'pointer': overlay.remotePointer(m.from, m, state.peers.get(m.from)); break;
    case 'draw': overlay.remoteDraw(m); break;
    case 'clear': overlay.clear(); { const p = state.peers.get(m.from); if (p) toast(`${p.name} limpou a tinta`, p.color); } break;
    case 'react': spawnReaction(m.emoji, state.peers.get(m.from)); ui?.sound('pop'); break;
    case 'board': {
      extras?.setBoard(m.on, m.items);
      const p = state.peers.get(m.by);
      if (p && m.by !== state.me.id) toast(p.name + (m.on ? ' abriu o quadro branco' : ' fechou o quadro branco'), p.color);
      break;
    }
  }
}

function onSettings(next, by) {
  const prev = state.settings;
  state.settings = { ...DEFAULT_SETTINGS, ...next };
  const s = state.settings;
  if (by !== state.me.id) {
    const changes = [];
    if (s.locked !== prev.locked) changes.push(s.locked ? 'Sala trancada' : 'Sala destrancada');
    if (s.lobby !== prev.lobby) changes.push(s.lobby ? 'Sala de espera ligada' : 'Sala de espera desligada');
    if (s.present !== prev.present) changes.push(s.present === 'all' ? 'Todos podem transmitir' : 'Só o anfitrião transmite');
    if (s.ink !== prev.ink) changes.push(s.ink ? 'Tinta liberada' : 'Tinta desativada pelo anfitrião');
    if (s.reactions !== prev.reactions) changes.push(s.reactions ? 'Reações liberadas' : 'Reações desativadas');
    if (s.chat !== prev.chat) changes.push(s.chat ? 'Chat liberado' : 'Chat desativado pelo anfitrião');
    if (changes.length) { toast(changes.join(' · '), 'var(--muted)', 3500); sysChat(changes.join(' · ')); }
  }
  if (!inkAllowed() && overlay.getTool() !== 'none' && !['blur', 'spot'].includes(overlay.getTool())) overlay.setTool('none');
  features.onSettings(prev);
  extras?.renderWatermark();
  extras?.syncPip();
  ui?.applyAccent(state.settings.accent);
  renderAll();
  if (!el.popover.hidden && el.popover.classList.contains('sec')) el.popover.innerHTML = securityMenu();
}

// ---------------------------------------------------------------------------
// WebRTC
// ---------------------------------------------------------------------------
const amPresenter = () => state.presenter && state.presenter === state.me.id;

function newPc(pid) {
  const pc = new RTCPeerConnection({
    iceServers: state.config.iceServers,
    bundlePolicy: 'max-bundle',
    iceTransportPolicy: state.relay && state.turn ? 'relay' : 'all',
  });
  state.pcs.set(pid, pc);
  pc.onicecandidate = (e) => { if (e.candidate) wsSend({ t: 'signal', to: pid, data: { candidate: e.candidate } }); };
  pc.onconnectionstatechange = () => {
    const cs = pc.connectionState;
    clearTimeout(pc._dcTimer);
    if (cs === 'failed') recover(pid, pc);
    // "disconnected" costuma voltar sozinho; se passar de 3s, reinicia o ICE.
    if (cs === 'disconnected') pc._dcTimer = setTimeout(() => { if (pc.connectionState === 'disconnected') recover(pid, pc); }, 3000);
    if (cs === 'connected') {
      pc._restarts = 0;
      sasFor(pc).then((s) => { if (s && state.pcs.get(pid) === pc) { state.sas.set(pid, s); renderPeople(); renderVerify(); } });
    }
    if (pid === state.presenter) renderStage();
  };
  pc.ontrack = (e) => {
    if (pid !== state.presenter) return;
    // Menor atraso possível para tela compartilhada.
    try {
      if ('jitterBufferTarget' in e.receiver) e.receiver.jitterBufferTarget = 0;
      else e.receiver.playoutDelayHint = 0;
    } catch { /* navegador sem suporte */ }
    const stream = e.streams[0] || new MediaStream([e.track]);
    state.remoteStream = stream;
    attachVideo(stream, false);
  };
  return pc;
}

const pcHealthy = (pid) => {
  const pc = state.pcs.get(pid);
  return !!pc && ['new', 'connecting', 'connected'].includes(pc.connectionState);
};

/** Apresentador: garante conexão com todos (sem refazer as que estão boas). */
function syncPresenterPcs() {
  for (const [pid, p] of state.peers) if (!p.away && !pcHealthy(pid)) connectTo(pid);
}

function recover(pid, pc) {
  if (state.pcs.get(pid) !== pc) return;
  if (amPresenter()) iceRestart(pid);
  else if (pid === state.presenter && Date.now() - (pc._askAt || 0) > 3000) {
    pc._askAt = Date.now();
    wsSend({ t: 'signal', to: pid, data: { want: 'restart' } });
  }
}

/** Reinicia só o caminho de rede (ICE) — bem mais rápido que refazer a conexão. */
async function iceRestart(pid) {
  const pc = state.pcs.get(pid);
  if (!pc || !state.localStream) return;
  if (pc.signalingState !== 'stable') return;
  pc._restarts = (pc._restarts || 0) + 1;
  if (pc._restarts > 2) {
    if (!pc._retried) { connectTo(pid, true); return; }
    toast('Não foi possível conectar com ' + (state.peers.get(pid)?.name || 'um participante') + ' (rede restrita — configure um TURN)', 'var(--danger)', 5000);
    return;
  }
  try {
    const offer = await pc.createOffer({ iceRestart: true });
    await pc.setLocalDescription(offer);
    wsSend({ t: 'signal', to: pid, data: { sdp: pc.localDescription, restart: true } });
  } catch { connectTo(pid, true); }
}

// Codec por tipo de conteúdo: VP9/AV1 deixam texto mais nítido por bit;
// H.264/VP8 usam aceleração de hardware e aguentam melhor movimento.
const CODEC_ORDER = {
  detail: ['video/VP9', 'video/AV1', 'video/H264', 'video/VP8'],
  motion: ['video/H264', 'video/VP8', 'video/VP9', 'video/AV1'],
};
function preferCodecs(pc) {
  try {
    const caps = window.RTCRtpReceiver?.getCapabilities?.('video');
    if (!caps) return;
    const order = CODEC_ORDER[QUALITY[state.quality].hint === 'motion' ? 'motion' : 'detail'];
    const rank = (c) => { const i = order.indexOf(c.mimeType); return i < 0 ? order.length : i; };
    const codecs = [...caps.codecs].sort((a, b) => rank(a) - rank(b));
    for (const t of pc.getTransceivers()) {
      if (t.sender.track?.kind === 'video' && t.setCodecPreferences) t.setCodecPreferences(codecs);
    }
  } catch { /* mantém padrão do navegador */ }
}

async function connectTo(pid, retry = false) {
  if (!state.localStream) return;
  closePc(pid);
  const pc = newPc(pid);
  pc._retried = retry;
  for (const track of state.localStream.getTracks()) pc.addTrack(track, state.localStream);
  preferCodecs(pc);
  await applyBitrate(pc);
  await features.afterConnect(pc);
  try {
    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    wsSend({ t: 'signal', to: pid, data: { sdp: pc.localDescription } });
  } catch (err) { console.error(err); }
}

async function onSignal(from, data) {
  if (!data) return;
  try {
    if (data.want === 'restart') {
      if (amPresenter()) iceRestart(from);
      return;
    }
    if (data.sdp?.type === 'offer') {
      if (from !== state.presenter) return;
      let pc = state.pcs.get(from);
      // ICE restart reaproveita a conexão; oferta nova recria.
      if (!data.restart || !pc || pc.signalingState === 'closed') {
        closePc(from);
        pc = newPc(from);
      }
      await pc.setRemoteDescription(data.sdp);
      await flushIce(from);
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      wsSend({ t: 'signal', to: from, data: { sdp: pc.localDescription } });
    } else if (data.sdp?.type === 'answer') {
      const pc = state.pcs.get(from);
      if (pc && pc.signalingState === 'have-local-offer') {
        await pc.setRemoteDescription(data.sdp);
        await flushIce(from);
      }
    } else if (data.candidate) {
      const pc = state.pcs.get(from);
      if (pc?.remoteDescription) await pc.addIceCandidate(data.candidate).catch(() => {});
      else {
        if (!state.pendingIce.has(from)) state.pendingIce.set(from, []);
        state.pendingIce.get(from).push(data.candidate);
      }
    }
  } catch (err) { console.error('signal', err); }
}

async function flushIce(pid) {
  const pc = state.pcs.get(pid);
  const list = state.pendingIce.get(pid) || [];
  state.pendingIce.delete(pid);
  for (const c of list) await pc.addIceCandidate(c).catch(() => {});
}

function closePc(pid) {
  const pc = state.pcs.get(pid);
  if (pc) { pc.ontrack = null; pc.onconnectionstatechange = null; pc.close(); }
  state.pcs.delete(pid);
  state.pendingIce.delete(pid);
  state.stats.last.delete(pid);
  if (state.sas.delete(pid)) renderVerify();
}
function closeAllPcs() { for (const id of [...state.pcs.keys()]) closePc(id); }

function onPresenter(id) {
  const prev = state.presenter;
  state.presenter = id;
  if (prev && prev !== id) {
    if (prev === state.me.id) stopShare(false);
    else { closePc(prev); detachVideo(); }
  }
  if (id && id === state.me.id) {
    syncPresenterPcs();
  } else if (id && id !== prev) {
    const p = state.peers.get(id);
    if (p) { toast(`${p.name} começou a transmitir`, p.color); sysChat(`${p.name} começou a transmitir`); }
  } else if (!id && prev && prev !== state.me.id) {
    const p = state.peers.get(prev);
    if (p) toast(`${p.name} parou de transmitir`, p.color);
  }
  renderAll();
}

// Código de verificação: hash das impressões digitais DTLS dos dois lados.
// Se o servidor interceptasse a conexão, cada lado veria emojis diferentes.
async function sasFor(pc) {
  const fp = (d) => ((d?.sdp || '').match(/a=fingerprint:\S+ ([0-9A-F:]+)/i) || [])[1];
  const a = fp(pc.localDescription), b = fp(pc.remoteDescription);
  if (!a || !b || !crypto.subtle) return null;
  const data = new TextEncoder().encode([a.toUpperCase(), b.toUpperCase()].sort().join('|'));
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', data));
  return [0, 1, 2, 3].map((i) => SAS[hash[i] % SAS.length]).join(' ');
}
function renderVerify() {
  const v = $('#verify');
  const s = !state.localStream && state.presenter ? state.sas.get(state.presenter) : null;
  v.hidden = !s;
  if (s) v.textContent = '🔒 ' + s;
}
$('#verify').addEventListener('click', () => toast('Compare estes emojis com o apresentador por voz ou outro app. Iguais = conexão direta, sem interceptação.', 'var(--accent)', 6000));

// ---------------------------------------------------------------------------
// Compartilhamento
// ---------------------------------------------------------------------------
async function getScreen() {
  const q = QUALITY[state.quality];
  return navigator.mediaDevices.getDisplayMedia({
    video: { ...q.c, cursor: 'always' },
    audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
    selfBrowserSurface: 'exclude',
    surfaceSwitching: 'include',
    systemAudio: 'include',
  });
}

async function startShare() {
  if (!CAN_SHARE) { toast('Seu navegador não suporta compartilhar tela', 'var(--danger)'); return; }
  if (state.localStream) return;
  if (!canPresentNow()) {
    wsSend({ t: 'request-present' });
    toast('Pedido enviado ao anfitrião', state.me.color);
    return;
  }
  let stream;
  try { stream = await getScreen(); }
  catch (err) { if (err.name !== 'NotAllowedError') toast('Falha ao capturar a tela', 'var(--danger)'); return; }
  setLocalStream(stream);
  features.onShareStart();
  if (state.presenter && state.presenter !== state.me.id) toast('Você assumiu a transmissão', state.me.color);
  wsSend({ t: 'present' });
}

function setLocalStream(stream) {
  const v = stream.getVideoTracks()[0];
  if (v) {
    v.contentHint = QUALITY[state.quality].hint;
    v.addEventListener('ended', () => { if (state.localStream === stream) stopShare(true); });
  }
  state.localStream = stream;
  attachVideo(stream, true);
}

function stopShare(notify = true) {
  if (!state.localStream) return;
  state.localStream.getTracks().forEach((t) => t.stop());
  state.localStream = null;
  features.onShareStop();
  closeAllPcs();
  detachVideo();
  if (state.recorder) stopRecording();
  if (notify) wsSend({ t: 'unpresent' });
  renderAll();
}

async function switchSource() {
  if (!state.localStream) return;
  let stream;
  try { stream = await getScreen(); } catch { return; }
  const old = state.localStream;
  const sameShape = !!old.getAudioTracks().length === !!stream.getAudioTracks().length;
  state.localStream = null; // evita que o 'ended' antigo derrube a transmissão
  old.getTracks().forEach((t) => t.stop());
  setLocalStream(stream);
  if (sameShape) {
    for (const pc of state.pcs.values()) {
      for (const s of pc.getSenders()) {
        const nt = stream.getTracks().find((t) => t.kind === s.track?.kind);
        if (nt) await s.replaceTrack(nt).catch(() => {});
      }
    }
  } else {
    for (const pid of state.peers.keys()) connectTo(pid);
  }
  await features.onSourceChanged();
  toast('Fonte trocada', state.me.color);
  renderAll();
}

async function setQuality(key) {
  state.quality = key;
  const q = QUALITY[key];
  const track = state.localStream?.getVideoTracks()[0];
  if (track) {
    track.contentHint = q.hint;
    await track.applyConstraints(q.c).catch(() => {});
    for (const pc of state.pcs.values()) await applyBitrate(pc);
  }
  toast(`Qualidade: ${q.label}`, state.me.color);
}

async function applyBitrate(pc) {
  const q = QUALITY[state.quality];
  for (const s of pc.getSenders()) {
    if (s.track?.kind !== 'video') continue;
    const p = s.getParameters();
    if (!p.encodings?.length) p.encodings = [{}];
    if (q.br) p.encodings[0].maxBitrate = q.br; else delete p.encodings[0].maxBitrate;
    p.degradationPreference = q.hint === 'motion' ? 'maintain-framerate' : 'maintain-resolution';
    await s.setParameters(p).catch(() => {});
  }
}

function attachVideo(stream, local) {
  const v = el.video;
  v.srcObject = stream;
  v.muted = local;
  v.classList.add('on');
  $('#unmute').hidden = true;
  v.play().catch(() => {
    v.muted = true;
    v.play().catch(() => {});
    if (!local && stream.getAudioTracks().length) $('#unmute').hidden = false;
  });
  renderAll();
  features.onVideo();
}
function detachVideo() {
  if (document.pictureInPictureElement) document.exitPictureInPicture().catch(() => {});
  el.video.srcObject = null;
  el.video.classList.remove('on');
  state.remoteStream = null;
  $('#unmute').hidden = true;
  $('#stats').hidden = true;
  renderAll();
  features.onVideo();
}
$('#unmute').addEventListener('click', () => { el.video.muted = false; el.video.play(); $('#unmute').hidden = true; });
el.video.addEventListener('resize', () => { renderStage(); overlay?.invalidate(); });

// ---------------------------------------------------------------------------
// Ferramentas: reações, gravação, captura, PiP, tela cheia
// ---------------------------------------------------------------------------
function react(emoji) {
  if (!reactAllowed()) { toast('Reações desativadas pelo anfitrião', 'var(--muted)'); return; }
  wsSend({ t: 'react', emoji });
  spawnReaction(emoji, state.me);
}
function spawnReaction(emoji, who) {
  if (!EMOJIS.includes(emoji)) return;
  const r = document.createElement('div');
  extras?.pipReact(emoji);
  r.className = 'reaction';
  r.style.left = `${8 + Math.random() * 84}%`;
  r.style.setProperty('--dx', `${(Math.random() - 0.5) * 120}px`);
  r.innerHTML = `${emoji}${who ? `<small style="color:${who.color}">${esc(who.name.split(' ')[0])}</small>` : ''}`;
  $('#reactions').append(r);
  setTimeout(() => r.remove(), 2700);
}

// Compositor: vídeo + camada de tinta/ponteiros num canvas do tamanho real do vídeo.
function makeCompositor() {
  const v = el.video;
  const out = document.createElement('canvas');
  const ink = document.createElement('canvas');
  const c = out.getContext('2d');
  const ic = ink.getContext('2d');
  return {
    canvas: out,
    draw() {
      const w = v.videoWidth || 1280, h = v.videoHeight || 720;
      if (out.width !== w || out.height !== h) { out.width = ink.width = w; out.height = ink.height = h; }
      c.drawImage(v, 0, 0, w, h);
      if (!overlay.isEmpty()) {
        overlay.renderTo(ic, w, h);
        c.drawImage(ink, 0, 0);
      }
      extras?.stamp(c, w, h);
    },
  };
}

function snapshot() {
  if (!el.video.classList.contains('on')) { toast('Nada para capturar ainda', 'var(--danger)'); return; }
  const comp = makeCompositor();
  comp.draw();
  el.stage.animate([{ filter: 'brightness(2.2)' }, { filter: 'none' }], { duration: 280 });
  comp.canvas.toBlob((b) => b && download(b, `gshare-${state.room}-${Date.now()}.png`), 'image/png');
  toast('Captura salva', state.me.color);
}

function startRecording() {
  if (!el.video.classList.contains('on')) { toast('Nada para gravar ainda', 'var(--danger)'); return; }
  if (!window.MediaRecorder) { toast('Gravação não suportada neste navegador', 'var(--danger)'); return; }
  const roomName = state.room;
  const comp = makeCompositor();
  comp.draw();
  // Só gera quadro quando o vídeo muda (ou há anotação animando): bem menos CPU que 60 quadros/s fixos.
  const manual = 'requestFrame' in (window.CanvasCaptureMediaStreamTrack?.prototype || {});
  const stream = comp.canvas.captureStream(manual ? 0 : 30);
  const vt = stream.getVideoTracks()[0];
  const v = el.video;
  let stopped = false;
  let inkTimer = 0;
  const push = () => { comp.draw(); if (manual) vt.requestFrame(); };
  if (v.requestVideoFrameCallback) {
    const onFrame = () => { if (stopped) return; push(); v.requestVideoFrameCallback(onFrame); };
    v.requestVideoFrameCallback(onFrame);
    const inkLoop = () => { if (stopped) return; if (!overlay.isEmpty()) push(); inkTimer = setTimeout(inkLoop, 1000 / 30); };
    inkLoop();
  } else {
    const loop = () => { if (stopped) return; push(); inkTimer = setTimeout(loop, 1000 / 30); };
    loop();
  }
  const src = el.video.srcObject;
  src?.getAudioTracks().forEach((t) => stream.addTrack(t));
  const mime = ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm', 'video/mp4']
    .find((m) => MediaRecorder.isTypeSupported(m)) || '';
  const rec = new MediaRecorder(stream, mime ? { mimeType: mime, videoBitsPerSecond: 6_000_000 } : undefined);
  const chunks = [];
  rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
  rec.onstop = () => {
    stopped = true;
    clearTimeout(inkTimer);
    clearInterval(rec._timer);
    const type = rec.mimeType || 'video/webm';
    download(new Blob(chunks, { type }), `gshare-${roomName}-${Date.now()}.${type.includes('mp4') ? 'mp4' : 'webm'}`);
    $('#rec-badge').hidden = true;
    toast('Gravação salva', state.me.color);
  };
  rec.start(1000);
  state.recorder = rec;
  state.recStart = Date.now();
  $('#rec-badge').hidden = false;
  $('#rec-time').textContent = '00:00';
  rec._timer = setInterval(() => { $('#rec-time').textContent = fmtTime(Date.now() - state.recStart); }, 500);
  toast('Gravando (inclui anotações) — a sala foi avisada', 'var(--danger)');
  wsSend({ t: 'recording', on: true });
  renderDock();
}
function stopRecording() {
  if (state.recorder) wsSend({ t: 'recording', on: false });
  state.recorder?.stop();
  state.recorder = null;
  renderDock();
}
const toggleRecording = () => (state.recorder ? stopRecording() : startRecording());

function renderRecNotice() {
  const names = [...state.recordingIds].filter((id) => id !== state.me.id).map((id) => state.peers.get(id)?.name).filter(Boolean);
  const n = $('#rec-notice');
  n.hidden = !names.length;
  n.textContent = names.length === 1 ? names[0] + ' está gravando' : names.length + ' pessoas gravando';
}

async function togglePip() {
  if (extras?.wmOn()) { toast('Picture-in-picture desativado: a sala usa marca d’água', 'var(--muted)'); return; }
  try {
    if (document.pictureInPictureElement) await document.exitPictureInPicture();
    else if (el.video.classList.contains('on')) await el.video.requestPictureInPicture();
  } catch { toast('Picture-in-picture indisponível', 'var(--danger)'); }
}
function toggleFullscreen() {
  if (document.fullscreenElement) document.exitFullscreen();
  else el.stage.requestFullscreen?.().catch(() => {});
}

function setTool(t) {
  if (!inkAllowed()) { toast('Tinta e ponteiro desativados pelo anfitrião', 'var(--muted)'); return; }
  const next = overlay.getTool() === t ? 'none' : t;
  overlay.setTool(next);
  if (next === 'none') wsSend({ t: 'pointer', x: null });
  renderDock();
}
const hasVideoNow = () => el.video.classList.contains('on');
function setToolDirect(tl) {
  if (!['blur', 'spot', 'ocr', 'none'].includes(tl) && !inkAllowed()) { toast('Tinta e ponteiro desativados pelo anfitrião', 'var(--muted)'); return; }
  overlay.setTool(tl);
  renderDock();
}
function clearInk() {
  if (!inkAllowed()) return;
  overlay.clear();
  wsSend({ t: 'clear' });
}

async function copyLink() {
  const url = `${location.origin}/r/${state.room}`;
  if (navigator.share && matchMedia('(pointer: coarse)').matches) {
    navigator.share({ title: 'GSHARE', text: 'Entre na minha sala no GSHARE — código ' + fmtCode(state.room), url }).catch(() => {});
    return;
  }
  try { await navigator.clipboard.writeText(url); toast('Link copiado', state.me.color); }
  catch { prompt('Copie o link:', url); }
}
$('#room-code').addEventListener('click', () => openInvite());

function leaveRoom() {
  state.leaving = true;
  stopShare(false);
  closeAllPcs();
  detachVideo();
  if (state.ws?.readyState === 1) state.ws.send(JSON.stringify({ t: 'bye' }));
  if (state.room) sessionStorage.removeItem(resumeKey());
  clearTimeout(lostToast);
  state.ws?.close();
  state.ws = null;
  state.room = null;
  state.presenter = null;
  state.peers.clear();
  state.me.id = null;
  state.me.host = false;
  state.me.canPresent = false;
  state.settings = { ...DEFAULT_SETTINGS };
  state.waiting = false;
  state.knocks.clear();
  state.presentReqs.clear();
  state.recordingIds.clear();
  state.sas.clear();
  renderRequests();
  renderRecNotice();
  renderVerify();
  overlay?.clear();
  overlay?.setTool('none');
  setPanel(false);
  closePopover();
  if ($('#invite-dialog').open) $('#invite-dialog').close();
  features.onLeave();
  extras?.onLeave();
  ui?.applyAccent('lime');
}

// ---------------------------------------------------------------------------
// Chat
// ---------------------------------------------------------------------------
function chatEmpty() {
  el.chatList.innerHTML = '<li class="chat-empty">Nenhuma mensagem ainda.<br/>Diga oi 👋</li>';
}
function linkify(text) {
  const frag = document.createDocumentFragment();
  const re = /https?:\/\/[^\s<]+/g;
  let last = 0, m;
  while ((m = re.exec(text))) {
    frag.append(text.slice(last, m.index));
    const a = document.createElement('a');
    a.href = m[0]; a.textContent = m[0]; a.target = '_blank'; a.rel = 'noopener noreferrer nofollow';
    frag.append(a);
    last = m.index + m[0].length;
  }
  frag.append(text.slice(last));
  return frag;
}
function addChat(m) {
  features.onChat(m);
  extras?.pipChat(m);
  state.lastChatTs = Math.max(state.lastChatTs || 0, m.ts || 0);
  $('.chat-empty', el.chatList)?.remove();
  const li = document.createElement('li');
  const who = document.createElement('div');
  who.className = 'who';
  who.setAttribute('translate', 'no');
  who.style.color = m.color;
  who.textContent = m.from === state.me.id ? `${m.name} (você)` : m.name;
  const time = document.createElement('time');
  time.textContent = new Date(m.ts).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  who.append(time);
  const text = document.createElement('div');
  text.className = 'text';
  text.append(linkify(m.text));
  li.append(who, text);
  el.chatList.append(li);
  trimChat();
  el.chatList.scrollTop = el.chatList.scrollHeight;
  typingPeers.delete(m.from);
  renderTyping();
  if (m.from !== state.me.id && !(state.panelOpen && state.panelTab === 'chat')) {
    state.unread++;
    renderBadge();
    if (!state.panelOpen) ui?.chatOverlay(m);
  }
}
// Mantém o DOM leve em salas longas.
/** Itens de chat especiais (ex.: arquivo) com a mesma lógica de não lidas. */
function appendChatNode(li, m) {
  extras?.pipChat(m);
  $('.chat-empty', el.chatList)?.remove();
  el.chatList.append(li);
  trimChat();
  el.chatList.scrollTop = el.chatList.scrollHeight;
  if (m.from !== state.me.id && !(state.panelOpen && state.panelTab === 'chat')) {
    state.unread++;
    renderBadge();
    if (!state.panelOpen) ui?.chatOverlay(m);
  }
}
function trimChat() {
  while (el.chatList.children.length > 200) el.chatList.firstElementChild.remove();
}
function sysChat(text) {
  $('.chat-empty', el.chatList)?.remove();
  const li = document.createElement('li');
  li.className = 'sys';
  li.textContent = text;
  el.chatList.append(li);
  trimChat();
  el.chatList.scrollTop = el.chatList.scrollHeight;
}

let lastTypingSent = 0;
el.chatInput.addEventListener('input', () => {
  const now = Date.now();
  if (now - lastTypingSent > 2000) { lastTypingSent = now; wsSend({ t: 'typing' }); }
});
$('#chat-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const text = el.chatInput.value.trim();
  if (!text || !chatAllowed()) return;
  wsSend({ t: 'chat', text });
  el.chatInput.value = '';
  lastTypingSent = 0;
});

const typingPeers = new Map();
function showTyping(id) {
  clearTimeout(typingPeers.get(id));
  typingPeers.set(id, setTimeout(() => { typingPeers.delete(id); renderTyping(); }, 3000));
  renderTyping();
}
function renderTyping() {
  const names = [...typingPeers.keys()].map((id) => state.peers.get(id)?.name).filter(Boolean);
  const t = $('#typing');
  t.hidden = !names.length;
  t.textContent = names.length === 1 ? `${names[0]} está digitando…` : `${names.length} pessoas digitando…`;
}

// ---------------------------------------------------------------------------
// Painel
// ---------------------------------------------------------------------------
function setPanel(open, tab) {
  state.panelOpen = open;
  if (tab) state.panelTab = tab;
  el.room.classList.toggle('panel-open', open);
  $$('.tab').forEach((t) => t.classList.toggle('active', t.dataset.tab === state.panelTab));
  $$('.panel-body').forEach((p) => { p.hidden = p.dataset.pane !== state.panelTab; });
  if (open && state.panelTab === 'chat') {
    state.unread = 0;
    el.chatInput.focus({ preventScroll: true });
  }
  renderBadge();
  renderDock();
}
$$('.tab').forEach((t) => t.addEventListener('click', () => setPanel(true, t.dataset.tab)));
$('#panel-close').addEventListener('click', () => setPanel(false));
$('#avatars').addEventListener('click', () => setPanel(true, 'people'));

function renderBadge() {
  const b = $('#chat-badge');
  b.hidden = !state.unread;
  b.textContent = state.unread > 9 ? '9+' : state.unread;
}

// ---------------------------------------------------------------------------
// Renderização
// ---------------------------------------------------------------------------
function everyone() {
  return [{ ...state.me, me: true }, ...state.peers.values()];
}

function renderAll() {
  renderStage();
  renderPeople();
  renderDock();
}

function renderStage() {
  const live = !!state.presenter;
  $('#live-dot').classList.toggle('on', live);
  const presenting = amPresenter() || !!state.localStream;
  const hasVideo = el.video.classList.contains('on');
  el.empty.hidden = presenting || hasVideo || !!extras?.boardVisible();
  const p = state.presenter && state.peers.get(state.presenter);
  const busy = !!p || state.waiting;
  $('#connecting').hidden = !busy;
  $('#invite-card').hidden = busy;
  if (state.waiting) {
    el.empty.hidden = false;
    $('#connecting-title').textContent = 'Aguardando o anfitrião…';
    $('#connecting-sub').textContent = 'Esta sala tem sala de espera. Avisamos que você chegou.';
  } else if (p) {
    $('#connecting-title').textContent = 'Conectando à tela de ' + p.name + '…';
    $('#connecting-sub').textContent = 'Isso costuma levar um segundo.';
  } else if (!el.empty.hidden && state.room) renderInvite($('#invite-card'), true);
  document.title = (live ? '● ' : '') + fmtCode(state.room || '') + ' · GSHARE';
  const chatOk = chatAllowed() && !!state.me.id;
  el.chatInput.disabled = !chatOk;
  el.chatInput.placeholder = state.me.id && !chatAllowed() ? 'Chat desativado pelo anfitrião' : 'Mensagem…';
  renderVerify();
  ui?.onStage();
  extras?.layoutBoard();
  extras?.renderWatermark();
  extras?.syncPip();
}

// ---------------------------------------------------------------------------
// Convite: código em blocos, link, QR, envio
// ---------------------------------------------------------------------------
const qrCache = new Map();
function qrFor(url) {
  if (!qrCache.has(url)) { try { qrCache.set(url, qrSvg(url)); } catch { qrCache.set(url, ''); } }
  return qrCache.get(url);
}

function renderInvite(target, inStage) {
  const url = roomUrl();
  const others = state.peers.size;
  const key = [state.room, others, inStage, !!state.me.id, canPresentNow()].join('|');
  if (target._key === key) return;
  target._key = key;
  const eyebrow = !state.me.id ? '// conectando…'
    : others === 0 ? '// você é o primeiro aqui'
    : '// ' + (others + 1) + ' pessoas na sala';
  const title = inStage
    ? (others === 0 ? 'Sala pronta.<br/>Convide alguém.' : 'Ninguém transmitindo ainda.')
    : 'Convide para a sala';
  const sub = inStage && others > 0
    ? 'Compartilhe sua tela — ou chame mais gente com o código.'
    : 'Quem tiver o código ou o link entra direto, sem cadastro.';
  const wa = 'https://wa.me/?text=' + encodeURIComponent('Entra na minha sala no GSHARE: ' + url + ' (código ' + fmtCode(state.room) + ')');
  const qr = qrFor(url);
  target.innerHTML =
    '<div class="invite-main">' +
      '<p class="eyebrow mono">' + eyebrow + '</p>' +
      '<h2>' + title + '</h2>' +
      '<p class="muted">' + sub + '</p>' +
      tilesHTML(state.room) +
      '<div class="link-box"><span class="mono">' + esc(url.replace(/^https?:\/\//, '')) + '</span>' +
        '<button type="button" class="btn btn-ghost" data-copy="link">' + icons.copy + ' Copiar link</button></div>' +
      '<div class="invite-actions">' +
        (inStage && CAN_SHARE ? '<button type="button" class="btn btn-primary" data-inv="share">' + (canPresentNow() ? icons.screen + ' Compartilhar minha tela' : icons.hand + ' Pedir para transmitir') + '</button>' : '') +
        (inStage ? '<button type="button" class="btn btn-ghost" data-inv="board">' + icons.board + ' ' + 'Quadro branco' + '</button>' : '') +
        (navigator.share ? '<button type="button" class="btn btn-ghost" data-inv="native">' + icons.send + ' Enviar…</button>' : '') +
        '<a class="btn btn-ghost" href="' + wa + '" target="_blank" rel="noopener noreferrer">WhatsApp</a>' +
      '</div>' +
    '</div>' +
    (qr ? '<div class="invite-qr"><div class="qr">' + qr + '</div><small>aponte a câmera do celular</small></div>' : '');
}

function openInvite() {
  if (!state.room) return;
  const body = $('#invite-dialog-body');
  body._key = null;
  renderInvite(body, false);
  closePopover();
  $('#invite-dialog').showModal();
}
$('#invite-close').addEventListener('click', () => $('#invite-dialog').close());
$('#invite-dialog').addEventListener('click', (e) => { if (e.target.id === 'invite-dialog') $('#invite-dialog').close(); });

document.addEventListener('click', (e) => {
  const c = e.target.closest('[data-copy]');
  if (c) {
    const code = state.room;
    if (c.dataset.copy === 'code') copyText(fmtCode(code), 'Código ' + fmtCode(code) + ' copiado', c);
    else copyText(roomUrl(code), 'Link copiado', c);
    return;
  }
  const inv = e.target.closest('[data-inv]');
  if (!inv) return;
  if (inv.dataset.inv === 'share') startShare();
  if (inv.dataset.inv === 'board') extras.toggleBoard();
  if (inv.dataset.inv === 'native') {
    navigator.share({ title: 'GSHARE', text: 'Entre na minha sala no GSHARE — código ' + fmtCode(state.room), url: roomUrl() }).catch(() => {});
  }
});


function renderPeople() {
  const all = everyone();
  const av = $('#avatars');
  av.innerHTML = '';
  all.slice(0, 5).forEach((p) => {
    const a = document.createElement('span');
    a.className = `avatar${p.id && p.id === state.presenter ? ' presenting' : ''}${p.away ? ' away' : ''}`;
    a.style.background = p.color;
    a.textContent = initials(p.name);
    a.dataset.sid = p.me ? state.me.id : p.id;
    a.setAttribute('translate', 'no');
    a.title = p.me ? `${p.name} (você)` : p.name;
    av.append(a);
  });
  if (all.length > 5) {
    const more = document.createElement('span');
    more.className = 'avatar more';
    more.textContent = `+${all.length - 5}`;
    av.append(more);
  }
  $('#people-count').textContent = all.length;
  const list = $('#people-list');
  list.innerHTML = '';
  for (const p of all) {
    const li = document.createElement('li');
    const live = p.id && p.id === state.presenter;
    const sas = !p.me && state.sas.get(p.id);
    const tag = p.away ? '<span class="tag">reconectando…</span>'
      : live ? '<span class="tag live">● transmitindo</span>'
      : p.host ? '<span class="tag host">' + icons.crown + ' anfitrião</span>'
      : '<span class="tag">' + (p.canPresent ? 'pode transmitir' : 'assistindo') + '</span>';
    const acts = state.me.host && !p.me
      ? '<span class="pacts">' + features.peopleActs(p) +
          (p.host ? '' : '<button class="icon-btn ' + (p.canPresent ? 'on' : '') + '" data-pa="grant" data-id="' + esc(p.id) + '" title="' + (p.canPresent ? 'Revogar transmissão' : 'Permitir transmitir') + '">' + icons.screen + '</button>') +
          '<button class="icon-btn kick" data-pa="kick" data-id="' + esc(p.id) + '" title="Remover da sala">' + icons.userX + '</button>' +
        '</span>'
      : '';
    if (p.away) li.className = 'away';
    li.innerHTML = '<span class="avatar" data-sid="' + esc(p.me ? state.me.id : p.id) + '" style="background:' + p.color + '" translate="no">' + esc(initials(p.name)) + '</span>' +
      '<span class="pinfo"><span><span translate="no">' + esc(p.name) + '</span>' + (p.me ? ' <span class="muted">(você)</span>' : '') + features.peopleExtras(p) + '</span>' +
      (sas ? '<small title="Código de verificação">🔒 ' + sas + (state.localStream ? '<span class="qdot" data-qid="' + esc(p.id) + '"></span>' : '') + '</small>' : '') + '</span>' +
      tag + (acts || (!state.me.host ? features.peopleActs(p) : ''));
    list.append(li);
  }
  features.paintSpeaking();
}

$('#people-list').addEventListener('click', (e) => {
  const b = e.target.closest('[data-pa]');
  if (b?.dataset.pa === 'lower') { features.lowerHand(b.dataset.id); return; }
  if (!b || !state.me.host) return;
  const p = state.peers.get(b.dataset.id);
  if (!p) return;
  if (b.dataset.pa === 'grant') {
    wsSend({ t: 'grant', id: p.id, allow: !p.canPresent });
    state.presentReqs.delete(p.id);
    renderRequests();
  }
  if (b.dataset.pa === 'kick' && confirm('Remover ' + p.name + ' da sala?')) wsSend({ t: 'kick', id: p.id });
});

// ---------------------------------------------------------------------------
// Pedidos (entrada / transmissão) para o anfitrião
// ---------------------------------------------------------------------------
function renderRequests() {
  const box = $('#requests');
  if (!state.me.host) { box.innerHTML = ''; return; }
  const card = (p, kind) => '<div class="req">' +
    '<span class="avatar" style="background:' + p.color + '">' + esc(initials(p.name)) + '</span>' +
    '<div class="req-text"><b>' + esc(p.name) + '</b><span>' + (kind === 'knock' ? 'quer entrar na sala' : 'quer transmitir a tela') + '</span></div>' +
    '<button class="btn btn-ghost" data-req="' + kind + '-no" data-id="' + esc(p.id) + '">Recusar</button>' +
    '<button class="btn btn-primary" data-req="' + kind + '-yes" data-id="' + esc(p.id) + '">' + (kind === 'knock' ? 'Aceitar' : 'Permitir') + '</button>' +
    '</div>';
  box.innerHTML = (state.knocks.size > 1 ? '<button class="btn btn-primary req-all" data-req="all">' + t('Aceitar todos') + ' (' + state.knocks.size + ')</button>' : '') +
    [...state.knocks.values()].map((p) => card(p, 'knock')).join('') +
    [...state.presentReqs.values()].map((p) => card(p, 'present')).join('');
  const total = state.knocks.size + state.presentReqs.size;
  if (total) document.title = '(' + total + ') ' + fmtCode(state.room) + ' · GSHARE';
}
$('#requests').addEventListener('click', (e) => {
  const b = e.target.closest('[data-req]');
  if (!b) return;
  if (b.dataset.req === 'all') { wsSend({ t: 'admit-all' }); state.knocks.clear(); renderRequests(); return; }
  const id = b.dataset.id;
  const [kind, ans] = b.dataset.req.split('-');
  if (kind === 'knock') { wsSend({ t: 'admit', id, allow: ans === 'yes' }); state.knocks.delete(id); }
  else { wsSend({ t: 'grant', id, allow: ans === 'yes' }); state.presentReqs.delete(id); }
  renderRequests();
});

function dockBtn({ id, icon, tip, key, active, cls = '', label, disabled, dot }) {
  return `<button class="dock-btn ${cls} ${active ? 'active' : ''}" data-act="${id}" ${disabled ? 'disabled' : ''}
    data-tip="${esc(tip)}${key ? ` · ${key}` : ''}" aria-label="${esc(tip)}">${icon}${label ? `<span>${label}</span>` : ''}${dot ? '<span class="dot"></span>' : ''}</button>`;
}

function renderDock() {
  if (!overlay) return;
  const sharing = !!state.localStream;
  const tool = overlay.getTool();
  const fx = features.dock();
  el.dock.innerHTML = [
    sharing
      ? dockBtn({ id: 'share', icon: icons.stop, tip: 'Parar transmissão', key: 'S', cls: 'primary live', label: 'Parar' })
      : canPresentNow() || !state.me.id
        ? dockBtn({ id: 'share', icon: icons.screen, tip: 'Compartilhar tela', key: 'S', cls: 'primary', label: 'Compartilhar', disabled: !CAN_SHARE || state.waiting })
        : dockBtn({ id: 'share', icon: icons.hand, tip: 'Pedir ao anfitrião para transmitir', key: 'S', cls: 'primary', label: 'Pedir para transmitir', disabled: !CAN_SHARE }),
    sharing ? dockBtn({ id: 'swap', icon: icons.swap, tip: 'Trocar fonte' }) : '',
    fx.present,
    '<span class="sep"></span>',
    fx.media,
    '<span class="sep"></span>',
    dockBtn({ id: 'pointer', icon: icons.pointer, tip: inkAllowed() ? 'Ponteiro laser' : 'Desativado pelo anfitrião', key: 'P', active: tool === 'pointer', disabled: !inkAllowed() }),
    dockBtn({ id: 'pen', icon: icons.pen, tip: inkAllowed() ? 'Tinta' : 'Desativado pelo anfitrião', key: 'D', active: fx.penActive, disabled: !inkAllowed() }),
    dockBtn({ id: 'react', icon: icons.smile, tip: reactAllowed() ? 'Reagir' : 'Desativado pelo anfitrião', key: '1–8', disabled: !reactAllowed() }),
    fx.replay,
    hasVideoNow() ? dockBtn({ id: 'ocr', icon: icons.textscan, tip: 'Copiar texto da tela', key: 'Q' }) : dockBtn({ id: 'board', icon: icons.board, tip: 'Quadro branco', key: 'W', active: !!extras?.boardOn }),
    fx.hand,
    '<span class="sep"></span>',
    dockBtn({ id: 'invite', icon: icons.userPlus, tip: 'Convidar', key: 'I', cls: 'opt-hide' }),
    dockBtn({ id: 'security', icon: icons.shield, tip: state.me.host ? 'Segurança da sala' : 'Segurança', key: 'K', active: state.settings.locked || state.settings.lobby }),
    dockBtn({ id: 'chat', icon: icons.chat, tip: 'Chat', key: 'C', active: state.panelOpen, dot: state.unread > 0 }),
    fx.more,
    dockBtn({ id: 'full', icon: icons.expand, tip: 'Tela cheia', key: 'F', cls: 'opt-hide' }),
    '<span class="sep"></span>',
    dockBtn({ id: 'leave', icon: icons.leave, tip: 'Sair da sala', cls: 'danger' }),
  ].join('');
}

const ACTIONS = {
  share: () => (state.localStream ? stopShare(true) : startShare()),
  swap: switchSource,
  quality: (btn) => openPopover(btn, qualityMenu()),
  pointer: () => setTool('pointer'),
  pen: (btn) => {
    if (['pen', 'arrow', 'rect', 'text', 'step'].includes(overlay.getTool())) openPopover(btn, features.shapesMenu(penMenu()), 'shapes');
    else setTool('pen');
  },
  react: (btn) => openPopover(btn, reactMenu()),
  chat: () => setPanel(!state.panelOpen, 'chat'),
  invite: () => openInvite(),
  board: () => extras.toggleBoard(),
  ocr: () => extras.startOcr(),
  security: (btn) => openPopover(btn, securityMenu(), 'sec'),
  record: toggleRecording,
  snap: snapshot,
  pip: togglePip,
  full: toggleFullscreen,
  leave: () => navigate('/'),
};
el.dock.addEventListener('click', (e) => {
  const b = e.target.closest('[data-act]');
  if (!b) return;
  const act = b.dataset.act;
  if (!['quality', 'react', 'pen', 'security', 'present', 'more'].includes(act)) closePopover();
  const fn = ACTIONS[act] || features.actions[act];
  if (fn) fn(b);
});
el.dock.addEventListener('contextmenu', (e) => {
  const b = e.target.closest('[data-act="pen"]');
  if (b) { e.preventDefault(); openPopover(b, features.shapesMenu(penMenu()), 'shapes'); }
});

// ---------------------------------------------------------------------------
// Popovers
// ---------------------------------------------------------------------------
function openPopover(anchor, html, cls = '') {
  const pop = el.popover;
  if (!pop.hidden && pop._anchor === anchor) { closePopover(); return; }
  pop.className = 'popover ' + cls;
  pop.innerHTML = html;
  pop.hidden = false;
  pop._anchor = anchor;
  const r = anchor.getBoundingClientRect();
  const pr = pop.getBoundingClientRect();
  const left = Math.max(8, Math.min(window.innerWidth - pr.width - 8, r.left + r.width / 2 - pr.width / 2));
  pop.style.left = `${left}px`;
  pop.style.top = `${r.top - pr.height - 12}px`;
}
function closePopover() { el.popover.hidden = true; el.popover._anchor = null; }
document.addEventListener('pointerdown', (e) => {
  if (!el.popover.hidden && !el.popover.contains(e.target) && !e.target.closest('[data-act]')) closePopover();
});

function securityMenu() {
  const s = state.settings;
  const sw = (on) => '<span class="sw ' + (on ? 'on' : '') + '"></span>';
  const row = (key, label, on) => '<button class="opt" data-set="' + key + '"><span>' + label + '</span>' + sw(on) + '</button>';
  let html = '';
  if (state.me.host) {
    html += '<h6>Controle da sala (anfitrião)</h6>' +
      row('lobby', 'Sala de espera (aprovar entradas)', s.lobby) +
      row('locked', 'Trancar sala', s.locked) +
      row('present', 'Todos podem transmitir', s.present === 'all') +
      row('ink', 'Tinta e ponteiro dos outros', s.ink) +
      row('reactions', 'Reações', s.reactions) +
      row('chat', 'Chat', s.chat) +
      row('watermark', 'Marca d’água com o nome de quem assiste', !!s.watermark) +
      features.securityRows(row) +
      ui.accentRow() +
      (state.presenter && state.presenter !== state.me.id ? '<button class="opt" data-stop><span>Encerrar transmissão atual</span><small>' + esc(state.peers.get(state.presenter)?.name || '') + '</small></button>' : '') +
      '<hr/>';
  } else {
    const on = [s.locked && 'trancada', s.lobby && 'sala de espera', s.present === 'host' && 'só anfitrião transmite'].filter(Boolean);
    html += '<h6>Sala</h6><p class="note">' + (on.length ? 'Proteções ativas: ' + on.join(', ') + '.' : 'Sem restrições ativas.') + ' Só o anfitrião muda isso.</p><hr/>';
  }
  html += '<h6>Privacidade</h6>' +
    '<button class="opt" data-relay ' + (state.turn ? '' : 'disabled') + '><span>Ocultar meu IP (via relay)</span>' + sw(state.relay && state.turn) + '</button>' +
    features.privacyRows(sw) +
    '<p class="note">' + (state.turn ? 'Sua conexão passa por um servidor TURN; os outros não veem seu IP. Vale para as próximas conexões.' : 'Indisponível: o servidor não tem TURN configurado.') + '</p>';
  const sas = !state.localStream && state.presenter ? state.sas.get(state.presenter) : null;
  html += '<h6>Verificação</h6>' + (sas
    ? '<div class="sas">' + sas + '</div><p class="note">Peça ao apresentador para ler os emojis dele (por voz ou outro app). Iguais = ninguém interceptou.</p>'
    : '<p class="note">' + (state.localStream ? 'Os emojis de cada espectador aparecem na aba Pessoas.' : 'Aparece quando você estiver assistindo uma transmissão.') + ' Mídia sempre criptografada (DTLS-SRTP).</p>');
  return html;
}

function qualityMenu() {
  return `<h6>Qualidade</h6>${Object.entries(QUALITY).map(([k, q]) =>
    `<button class="opt ${k === state.quality ? 'sel' : ''}" data-q="${k}"><span>${q.label}</span><small>${q.sub}</small></button>`).join('')}`;
}
function reactMenu() {
  return `<div class="emojis">${EMOJIS.map((e, i) => `<button data-e="${e}" title="${i + 1}">${e}</button>`).join('')}</div>`;
}
function penMenu() {
  const c = overlay.getColor();
  return `<h6>Cor da tinta</h6><div class="colors">${COLORS.map((x) =>
    `<button data-c="${x}" class="${x === c ? 'sel' : ''}" style="background:${x}"></button>`).join('')}</div>
    <button class="opt" data-keep><span>Tinta permanente</span><small>${overlay.getKeep() ? 'ligado' : 'desligado'}</small></button>
    <button class="opt" data-clear><span>Limpar tinta de todos</span><small>E</small></button>`;
}
el.popover.addEventListener('click', (e) => {
  const q = e.target.closest('[data-q]');
  if (q) { setQuality(q.dataset.q); closePopover(); renderDock(); return; }
  const em = e.target.closest('[data-e]');
  if (em) { react(em.dataset.e); return; }
  const c = e.target.closest('[data-c]');
  if (c) { overlay.setColor(c.dataset.c); $$('[data-c]', el.popover).forEach((b) => b.classList.toggle('sel', b === c)); return; }
  if (e.target.closest('[data-keep]')) { overlay.setKeep(!overlay.getKeep()); el.popover.innerHTML = penMenu(); return; }
  if (e.target.closest('[data-clear]')) { clearInk(); closePopover(); return; }
  const set = e.target.closest('[data-set]');
  if (set && state.me.host) {
    const k = set.dataset.set;
    const s = state.settings;
    const patch = k === 'present' ? { present: s.present === 'all' ? 'host' : 'all' } : { [k]: !s[k] };
    if (k === 'locked' && !s.locked && !confirm('Trancar a sala? Ninguém novo conseguirá entrar.')) return;
    wsSend({ t: 'settings', settings: patch });
    return;
  }
  if (e.target.closest('[data-gaze]')) { features.toggleGaze(); el.popover.innerHTML = securityMenu(); return; }
  if (e.target.closest('[data-stop]') && state.me.host) { wsSend({ t: 'stop-presenter' }); closePopover(); return; }
  if (e.target.closest('[data-relay]') && state.turn) {
    state.relay = !state.relay;
    localStorage.setItem('gshare:relay', state.relay ? '1' : '0');
    toast(state.relay ? 'IP oculto nas próximas conexões' : 'Conexão direta reativada', state.me.color);
    el.popover.innerHTML = securityMenu();
  }
});

// ---------------------------------------------------------------------------
// Paleta de comandos + atalhos
// ---------------------------------------------------------------------------
const COMMANDS = [
  { label: () => (state.localStream ? 'Parar transmissão' : 'Compartilhar tela'), icon: icons.screen, key: 'S', run: ACTIONS.share },
  { label: () => 'Trocar fonte da transmissão', icon: icons.swap, when: () => !!state.localStream, run: switchSource },
  ...Object.entries(QUALITY).map(([k, q]) => ({ label: () => `Qualidade: ${q.label} (${q.sub})`, icon: icons.sliders, when: () => !!state.localStream, run: () => setQuality(k) })),
  { label: () => 'Ponteiro laser', icon: icons.pointer, key: 'P', run: () => setTool('pointer') },
  { label: () => 'Tinta', icon: icons.pen, key: 'D', run: () => setTool('pen') },
  { label: () => 'Limpar tinta de todos', icon: icons.eraser, key: 'E', run: clearInk },
  { label: () => `Tinta permanente: ${overlay.getKeep() ? 'desligar' : 'ligar'}`, icon: icons.pen, run: () => overlay.setKeep(!overlay.getKeep()) },
  { label: () => 'Abrir chat', icon: icons.chat, key: 'C', run: () => setPanel(true, 'chat') },
  { label: () => 'Ver participantes', icon: icons.user, run: () => setPanel(true, 'people') },
  { label: () => 'Convidar pessoas (código, link, QR)', icon: icons.userPlus, key: 'I', run: () => openInvite() },
  { label: () => 'Copiar link da sala', icon: icons.link, key: 'L', run: copyLink },
  { label: () => 'Segurança da sala', icon: icons.shield, key: 'K', run: () => { const b = $('[data-act="security"]'); if (b) openPopover(b, securityMenu(), 'sec'); } },
  { label: () => (state.settings.locked ? 'Destrancar sala' : 'Trancar sala'), icon: icons.lock, when: () => state.me.host, run: () => wsSend({ t: 'settings', settings: { locked: !state.settings.locked } }) },
  { label: () => (state.settings.lobby ? 'Desligar sala de espera' : 'Ligar sala de espera'), icon: icons.shield, when: () => state.me.host, run: () => wsSend({ t: 'settings', settings: { lobby: !state.settings.lobby } }) },
  { label: () => (state.recorder ? 'Parar gravação' : 'Gravar (com anotações)'), icon: icons.record, key: 'R', run: toggleRecording },
  { label: () => 'Capturar imagem', icon: icons.camera, key: 'T', run: snapshot },
  { label: () => 'Picture-in-picture', icon: icons.pip, run: togglePip },
  { label: () => 'Tela cheia', icon: icons.expand, key: 'F', run: toggleFullscreen },
  { label: () => 'Trocar meu nome', icon: icons.user, run: renameMe },
  ...EMOJIS.map((e, i) => ({ label: () => `Reagir ${e}`, icon: icons.smile, key: String(i + 1), run: () => react(e) })),
  { label: () => 'Sair da sala', icon: icons.leave, run: () => navigate('/') },
];

let palSel = 0;
let palItems = [];
function openPalette() {
  const d = $('#palette');
  $('#palette-input').value = '';
  renderPalette();
  d.showModal();
}
function renderPalette() {
  const q = $('#palette-input').value.toLowerCase().normalize('NFD').replace(/\p{Diacritic}/gu, '');
  palItems = COMMANDS.filter((c) => (!c.when || c.when()) &&
    c.label().toLowerCase().normalize('NFD').replace(/\p{Diacritic}/gu, '').includes(q));
  palSel = Math.min(palSel, Math.max(0, palItems.length - 1));
  $('#palette-list').innerHTML = palItems.map((c, i) =>
    `<li data-i="${i}" class="${i === palSel ? 'sel' : ''}">${c.icon}<span>${esc(c.label())}</span>${c.key ? `<kbd>${c.key}</kbd>` : ''}</li>`).join('')
    || '<li class="muted">Nenhum comando</li>';
}
function runPalette(i) {
  const c = palItems[i];
  $('#palette').close();
  if (c) c.run();
}
$('#palette-input').addEventListener('input', () => { palSel = 0; renderPalette(); });
$('#palette-input').addEventListener('keydown', (e) => {
  if (e.key === 'ArrowDown') { palSel = (palSel + 1) % Math.max(1, palItems.length); renderPalette(); e.preventDefault(); }
  if (e.key === 'ArrowUp') { palSel = (palSel - 1 + palItems.length) % Math.max(1, palItems.length); renderPalette(); e.preventDefault(); }
  if (e.key === 'Enter') { runPalette(palSel); e.preventDefault(); }
});
$('#palette-list').addEventListener('click', (e) => { const li = e.target.closest('[data-i]'); if (li) runPalette(+li.dataset.i); });
$('#palette').addEventListener('click', (e) => { if (e.target.id === 'palette') $('#palette').close(); });

function renameMe() {
  const n = prompt('Novo nome:', state.me.name);
  if (!n?.trim()) return;
  state.me.name = n.trim().slice(0, 24);
  localStorage.setItem('gshare:me', JSON.stringify({ name: state.me.name, color: state.me.color }));
  wsSend({ t: 'rename', name: state.me.name, color: state.me.color });
  renderPeople();
}

window.addEventListener('keydown', (e) => {
  if (el.room.hidden || $('#join-dialog').open || $('#invite-dialog').open) return;
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); $('#palette').open ? $('#palette').close() : openPalette(); return; }
  if ($('#palette').open) return;
  if (e.key === 'Escape') {
    if (!el.popover.hidden) closePopover();
    else if (isTyping()) document.activeElement.blur();
    else if (overlay.getTool() !== 'none') setTool(overlay.getTool());
    else if (state.panelOpen) setPanel(false);
    return;
  }
  if (isTyping() || e.ctrlKey || e.metaKey || e.altKey) return;
  const k = e.key.toLowerCase();
  if (features.keydown(e, k)) return;
  const map = {
    s: ACTIONS.share, p: () => setTool('pointer'), d: () => setTool('pen'), e: clearInk,
    c: ACTIONS.chat, i: () => openInvite(), w: () => extras.toggleBoard(), q: () => extras.startOcr(), u: () => extras.openPip(), k: () => { const b = $('[data-act="security"]'); if (b) openPopover(b, securityMenu(), 'sec'); }, f: toggleFullscreen, r: toggleRecording, t: snapshot, l: copyLink, '?': () => ui.shortcuts(),
  };
  if (map[k]) { e.preventDefault(); map[k](); return; }
  const n = Number(e.key);
  if (n >= 1 && n <= EMOJIS.length) react(EMOJIS[n - 1]);
});

// ---------------------------------------------------------------------------
// Estatísticas ao vivo
// ---------------------------------------------------------------------------
async function updateStats() {
  const s = $('#stats');
  if (!state.room || !state.me.id || document.hidden) return;
  if (state.localStream) {
    let bytes = 0;
    const now = performance.now();
    let kbps = 0;
    let codec = '';
    for (const [pid, pc] of state.pcs) {
      const rep = await pc.getStats().catch(() => null);
      if (!rep) continue;
      let b = 0;
      rep.forEach((r) => {
        if (r.type === 'outbound-rtp' && r.kind === 'video') {
          b += r.bytesSent;
          if (!codec && r.codecId) codec = (rep.get(r.codecId)?.mimeType || '').split('/')[1] || '';
        }
      });
      let rtt = 0, loss = 0;
      rep.forEach((r) => { if (r.type === 'remote-inbound-rtp' && r.kind === 'video') { rtt = r.roundTripTime || 0; loss = r.fractionLost || 0; } });
      const q = loss > 0.08 || rtt > 0.4 ? 'bad' : loss > 0.02 || rtt > 0.2 ? 'ok' : 'good';
      document.querySelectorAll('.qdot[data-qid="' + pid + '"]').forEach((d) => { d.className = 'qdot ' + q; d.title = Math.round(rtt * 1000) + ' ms · ' + Math.round(loss * 100) + '% perda'; });
      const last = state.stats.last.get(pid);
      if (last) kbps += ((b - last.b) * 8) / (now - last.t);
      state.stats.last.set(pid, { b, t: now });
      bytes += b;
    }
    const t = state.localStream.getVideoTracks()[0]?.getSettings() || {};
    const viewers = [...state.pcs.values()].filter((pc) => pc.connectionState === 'connected').length;
    s.textContent = `${viewers} assistindo · ${t.width || '?'}×${t.height || '?'} · ${(kbps / 1000).toFixed(1)} Mbps${codec ? ' · ' + codec : ''}`;
    s.hidden = false;
    return;
  }
  const pc = state.pcs.get(state.presenter);
  if (!pc || pc.connectionState !== 'connected') { s.hidden = true; return; }
  const rep = await pc.getStats().catch(() => null);
  if (!rep) return;
  let v = null, rtt = null;
  rep.forEach((r) => {
    if (r.type === 'inbound-rtp' && r.kind === 'video') v = r;
    if (r.type === 'candidate-pair' && r.state === 'succeeded' && r.nominated) rtt = r.currentRoundTripTime;
  });
  if (!v) return;
  const codec = v.codecId ? (rep.get(v.codecId)?.mimeType || '').split('/')[1] || '' : '';
  const now = performance.now();
  const last = state.stats.last.get('in');
  const kbps = last ? ((v.bytesReceived - last.b) * 8) / (now - last.t) : 0;
  state.stats.last.set('in', { b: v.bytesReceived, t: now });
  s.textContent = `${v.frameWidth || '?'}×${v.frameHeight || '?'} · ${Math.round(v.framesPerSecond || 0)}fps · ${(kbps / 1000).toFixed(1)} Mbps${rtt != null ? ` · ${Math.round(rtt * 1000)}ms` : ''}${codec ? ' · ' + codec : ''}`;
  s.hidden = false;
}
setInterval(updateStats, 2000);

// ---------------------------------------------------------------------------
// Boot
// ---------------------------------------------------------------------------
fetch('/config.json').then((r) => r.json()).then((c) => { if (c?.iceServers?.length && !state.me.id) state.config.iceServers = c.iceServers; }).catch(() => {});
window.addEventListener('beforeunload', () => { state.leaving = true; state.ws?.close(); });
window.addEventListener('keyup', (e) => { if (!el.room.hidden && !isTyping()) features.keyup(e); });

// API para os recursos plugáveis (features.js)
const app = {
  state, el, $, esc, icons,
  wsSend, toast, sysChat, renderAll, renderDock, renderPeople, openPopover, closePopover,
  makeCompositor, download, fmtCode, dockBtn, qualityMenu, setToolDirect, snapshot, togglePip, appendChatNode,
  overlay: () => overlay,
  toggleRecording: () => toggleRecording(),
  setPanel, normalizeCode, ROOM_RE, navigate, renderStage, canPresentNow, copyText, react, EMOJIS,
  extras: () => extras,
  sound: (k) => ui?.sound(k),
  ui: () => ui,
};
const features = createFeatures(app);
ui = createUI(app);
extras = createExtras(app);
COMMANDS.splice(COMMANDS.length - 1, 0,
  { label: () => 'Quadro branco', icon: icons.board, key: 'W', run: () => extras.toggleBoard() },
  { label: () => 'Copiar texto da tela', icon: icons.textscan, key: 'Q', when: hasVideoNow, run: () => extras.startOcr() },
  { label: () => 'Mini sala flutuante', icon: icons.pip, key: 'U', run: () => extras.openPip() });
ui.initOtp();
ui.startDemo();
if (location.hostname === 'localhost') window.__gs = { state, features, app }; // depuração local
COMMANDS.splice(COMMANDS.length - 1, 0, ...features.commands());

// tema, idioma, instalação
features.setTheme(localStorage.getItem('gshare:theme') || (matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark'));
startI18n();
const langBtn = $('#land-lang');
const paintLang = () => { langBtn.textContent = getLang().toUpperCase(); };
paintLang();
langBtn.addEventListener('click', () => { setLang(LANGS[(LANGS.indexOf(getLang()) + 1) % LANGS.length]); paintLang(); renderRecent(); });
$('#land-theme').addEventListener('click', () => features.toggleTheme());
if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('/sw.js').catch(() => {});

route();
