// Camada interativa sobre a tela: ponteiros laser, pings e tinta efêmera.
// Coordenadas trafegam normalizadas (0..1) em relação à área visível do vídeo,
// então todos veem o mesmo ponto independentemente do tamanho da janela.

const INK_LIFE = 3200;   // ms visível antes de começar a sumir
const INK_FADE = 1400;   // ms de fade
const POINTER_IDLE = 2500;
const TRAIL = 14;
const SEND_MS = 50;        // ponteiro: 20 msg/s no máximo
const SEND_MIN_DELTA = 0.0015; // ignora tremidas menores que ~0,15% da tela

export function createOverlay({ canvas, video, stage, send, self }) {
  const ctx = canvas.getContext('2d');
  let tool = 'none';
  let color = self().color;
  let keepInk = false;
  let dpr = 1;

  /** @type {Map<string, {x:number,y:number,name:string,color:string,trail:{x:number,y:number,t:number}[],seen:number}>} */
  const pointers = new Map();
  /** @type {Map<string, {color:string, pts:number[][], updated:number, keep:boolean, width:number}>} */
  const strokes = new Map();
  /** @type {{x:number,y:number,color:string,t:number}[]} */
  const pings = [];

  function resize() {
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = canvas.clientWidth * dpr;
    canvas.height = canvas.clientHeight * dpr;
  }
  new ResizeObserver(() => { resize(); invalidate(); }).observe(canvas);
  resize();

  // Retângulo real do conteúdo do vídeo (object-fit: contain).
  function contentRect(w = canvas.clientWidth, h = canvas.clientHeight) {
    const vw = video.videoWidth, vh = video.videoHeight;
    if (!video.classList.contains('on') || !vw || !vh) return { x: 0, y: 0, w, h };
    const s = Math.min(w / vw, h / vh);
    const cw = vw * s, ch = vh * s;
    return { x: (w - cw) / 2, y: (h - ch) / 2, w: cw, h: ch };
  }

  function toNorm(e) {
    const b = canvas.getBoundingClientRect();
    const r = contentRect();
    return {
      x: (e.clientX - b.left - r.x) / r.w,
      y: (e.clientY - b.top - r.y) / r.h,
    };
  }

  // ---------------- entrada local ----------------
  let lastPointerSend = 0;
  let lastSent = { x: -1, y: -1 };
  let drawing = null; // { id, pending: [] }
  let flushTimer = 0;

  // x/y = alvo recebido; rx/ry = posição desenhada (interpolada a cada quadro).
  function updatePointer(id, x, y, name, c, snap = false) {
    const now = performance.now();
    let p = pointers.get(id);
    if (!p) { p = { x, y, rx: x, ry: y, name, color: c, trail: [], seen: now }; pointers.set(id, p); }
    p.x = x; p.y = y; p.name = name; p.color = c; p.seen = now;
    if (snap) {
      p.rx = x; p.ry = y;
      p.trail.push({ x, y, t: now });
      if (p.trail.length > TRAIL) p.trail.shift();
    }
    invalidate();
  }

  function flushInk() {
    flushTimer = 0;
    if (!drawing || !drawing.pending.length) return;
    send({ t: 'draw', id: drawing.id, color, keep: keepInk, pts: drawing.pending });
    drawing.pending = [];
  }

  function addInk(id, pts, c, keep) {
    let s = strokes.get(id);
    if (!s) { s = { color: c, pts: [], updated: 0, keep }; strokes.set(id, s); }
    for (const p of pts) {
      if (Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1])) s.pts.push([p[0], p[1]]);
    }
    if (s.pts.length > 4000) s.pts.splice(0, s.pts.length - 4000);
    s.updated = performance.now();
    invalidate();
  }

  canvas.addEventListener('pointermove', (e) => {
    if (tool === 'none') return;
    const { x, y } = toNorm(e);
    const me = self();
    updatePointer('me', x, y, me.name, color, true);
    const now = performance.now();
    if (now - lastPointerSend > SEND_MS && (Math.abs(x - lastSent.x) > SEND_MIN_DELTA || Math.abs(y - lastSent.y) > SEND_MIN_DELTA)) {
      lastPointerSend = now;
      lastSent = { x, y };
      send({ t: 'pointer', x: +x.toFixed(4), y: +y.toFixed(4), color });
    }
    if (drawing) {
      const pt = [+x.toFixed(4), +y.toFixed(4)];
      addInk(drawing.id, [pt], color, keepInk);
      drawing.pending.push(pt);
      if (!flushTimer) flushTimer = setTimeout(flushInk, 40);
    }
  });

  canvas.addEventListener('pointerdown', (e) => {
    if (tool === 'none') return;
    canvas.setPointerCapture(e.pointerId);
    const { x, y } = toNorm(e);
    if (tool === 'pen') {
      drawing = { id: `${self().id}-${Date.now().toString(36)}`, pending: [[+x.toFixed(4), +y.toFixed(4)]] };
      addInk(drawing.id, drawing.pending, color, keepInk);
    } else if (tool === 'pointer') {
      pings.push({ x, y, color, t: performance.now() });
      invalidate();
      send({ t: 'pointer', x: +x.toFixed(4), y: +y.toFixed(4), color, ping: true });
    }
  });

  const endStroke = () => {
    if (!drawing) return;
    flushInk();
    drawing = null;
  };
  canvas.addEventListener('pointerup', endStroke);
  canvas.addEventListener('pointercancel', endStroke);
  canvas.addEventListener('pointerleave', () => {
    if (tool === 'none') return;
    pointers.delete('me');
    invalidate();
    send({ t: 'pointer', x: null });
  });

  // ---------------- renderização ----------------
  function render(target = ctx, W = canvas.width, H = canvas.height, scale = dpr, rect = null) {
    const now = performance.now();
    let busy = false;
    const r = rect || contentRect(W / scale, H / scale);
    const X = (nx) => (r.x + nx * r.w) * scale;
    const Y = (ny) => (r.y + ny * r.h) * scale;
    target.clearRect(0, 0, W, H);
    target.lineCap = 'round';
    target.lineJoin = 'round';

    // tinta
    for (const [id, s] of strokes) {
      const age = now - s.updated;
      let a = 1;
      if (!s.keep && age > INK_LIFE) a = 1 - (age - INK_LIFE) / INK_FADE;
      if (a <= 0) { strokes.delete(id); continue; }
      if (!s.keep) busy = true;
      if (s.pts.length === 0) continue;
      target.globalAlpha = a;
      target.strokeStyle = s.color;
      target.shadowColor = s.color;
      target.shadowBlur = 10 * scale;
      target.lineWidth = 3.5 * scale;
      target.beginPath();
      target.moveTo(X(s.pts[0][0]), Y(s.pts[0][1]));
      if (s.pts.length === 1) target.lineTo(X(s.pts[0][0]) + 0.1, Y(s.pts[0][1]));
      for (let i = 1; i < s.pts.length - 1; i++) {
        const mx = (s.pts[i][0] + s.pts[i + 1][0]) / 2;
        const my = (s.pts[i][1] + s.pts[i + 1][1]) / 2;
        target.quadraticCurveTo(X(s.pts[i][0]), Y(s.pts[i][1]), X(mx), Y(my));
      }
      if (s.pts.length > 1) {
        const last = s.pts[s.pts.length - 1];
        target.lineTo(X(last[0]), Y(last[1]));
      }
      target.stroke();
    }
    target.globalAlpha = 1;
    target.shadowBlur = 0;

    // pings
    for (let i = pings.length - 1; i >= 0; i--) {
      const p = pings[i];
      const k = (now - p.t) / 900;
      if (k >= 1) { pings.splice(i, 1); continue; }
      busy = true;
      target.strokeStyle = p.color;
      target.globalAlpha = 1 - k;
      target.lineWidth = 2 * scale;
      for (const off of [0, 0.25]) {
        const kk = Math.max(0, k - off);
        target.beginPath();
        target.arc(X(p.x), Y(p.y), (6 + kk * 46) * scale, 0, Math.PI * 2);
        target.stroke();
      }
    }
    target.globalAlpha = 1;

    // ponteiros
    for (const [id, p] of pointers) {
      const idle = now - p.seen;
      if (idle > POINTER_IDLE) { pointers.delete(id); continue; }
      busy = true;
      const a = idle > POINTER_IDLE - 600 ? (POINTER_IDLE - idle) / 600 : 1;
      // interpolação suave até o alvo (só no canvas principal)
      if (target === ctx) {
        const dx = p.x - p.rx, dy = p.y - p.ry;
        if (Math.abs(dx) > 1e-4 || Math.abs(dy) > 1e-4) {
          p.rx += dx * 0.35; p.ry += dy * 0.35;
          p.trail.push({ x: p.rx, y: p.ry, t: now });
          if (p.trail.length > TRAIL) p.trail.shift();
        }
      }
      // rastro
      const pts = p.trail.filter((q) => now - q.t < 260);
      if (pts.length > 1) {
        for (let i = 1; i < pts.length; i++) {
          target.globalAlpha = a * (i / pts.length) * 0.6;
          target.strokeStyle = p.color;
          target.lineWidth = (2 + (i / pts.length) * 5) * scale;
          target.beginPath();
          target.moveTo(X(pts[i - 1].x), Y(pts[i - 1].y));
          target.lineTo(X(pts[i].x), Y(pts[i].y));
          target.stroke();
        }
      }
      target.globalAlpha = a;
      const cx = X(p.rx), cy = Y(p.ry);
      target.fillStyle = p.color;
      target.shadowColor = p.color;
      target.shadowBlur = 18 * scale;
      target.beginPath();
      target.arc(cx, cy, 6 * scale, 0, Math.PI * 2);
      target.fill();
      target.shadowBlur = 0;
      target.fillStyle = '#fff';
      target.beginPath();
      target.arc(cx, cy, 2.2 * scale, 0, Math.PI * 2);
      target.fill();
      if (id !== 'me') {
        target.font = `600 ${11 * scale}px Inter, system-ui, sans-serif`;
        const label = p.name;
        const tw = target.measureText(label).width;
        const lx = cx + 10 * scale, ly = cy + 10 * scale;
        target.fillStyle = p.color;
        roundRect(target, lx, ly, tw + 12 * scale, 18 * scale, 6 * scale);
        target.fill();
        target.fillStyle = '#0a0a0b';
        target.fillText(label, lx + 6 * scale, ly + 13 * scale);
      }
    }
    target.globalAlpha = 1;
    return busy;
  }

  function roundRect(c, x, y, w, h, r) {
    c.beginPath();
    c.moveTo(x + r, y);
    c.arcTo(x + w, y, x + w, y + h, r);
    c.arcTo(x + w, y + h, x, y + h, r);
    c.arcTo(x, y + h, x, y, r);
    c.arcTo(x, y, x + w, y, r);
    c.closePath();
  }

  // Desenha só quando algo mudou ou ainda está animando (economiza CPU/bateria).
  let raf = 0;
  function frame() {
    raf = 0;
    if (render()) invalidate();
  }
  function invalidate() { if (!raf) raf = requestAnimationFrame(frame); }
  invalidate();

  return {
    setTool(t) { tool = t; stage.dataset.tool = t; if (t === 'none') pointers.delete('me'); invalidate(); },
    getTool: () => tool,
    setColor(c) { color = c; },
    getColor: () => color,
    setKeep(k) { keepInk = k; },
    getKeep: () => keepInk,
    remotePointer(from, msg, peer) {
      if (!peer) return;
      if (msg.x == null) { pointers.delete(from); invalidate(); return; }
      if (!Number.isFinite(msg.x) || !Number.isFinite(msg.y)) return;
      const c = typeof msg.color === 'string' ? msg.color : peer.color;
      updatePointer(from, msg.x, msg.y, peer.name, c);
      if (msg.ping) { pings.push({ x: msg.x, y: msg.y, color: c, t: performance.now() }); invalidate(); }
    },
    remoteDraw(msg) {
      if (typeof msg.id !== 'string' || !Array.isArray(msg.pts)) return;
      addInk(msg.id, msg.pts.slice(0, 500), typeof msg.color === 'string' ? msg.color : '#c8ff3d', !!msg.keep);
    },
    clear() { strokes.clear(); pings.length = 0; invalidate(); },
    removePeer(id) { pointers.delete(id); invalidate(); },
    invalidate,
    isEmpty: () => !strokes.size && !pointers.size && !pings.length,
    /** Renderiza tinta/ponteiros num contexto externo do tamanho do vídeo (captura/gravação). */
    renderTo(target, w, h) { render(target, w, h, 1, { x: 0, y: 0, w, h }); },
    destroy() { cancelAnimationFrame(raf); },
  };
}
