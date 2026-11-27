// Camada interativa sobre a tela: ponteiros laser, pings, tinta efêmera e formas
// (seta, retângulo, nota, número de passo) + ferramentas de área (borrar, holofote).
// Coordenadas trafegam normalizadas (0..1) em relação à área visível do vídeo,
// então todos veem o mesmo ponto independentemente do tamanho da janela.

const INK_LIFE = 3200;   // ms visível antes de começar a sumir
const INK_FADE = 1400;   // ms de fade
const POINTER_IDLE = 2500;
const TRAIL = 14;
const SEND_MS = 50;        // ponteiro: 20 msg/s no máximo
const SEND_MIN_DELTA = 0.0015; // ignora tremidas menores que ~0,15% da tela

const DRAG_TOOLS = ['arrow', 'rect', 'blur', 'spot', 'ocr'];
const CLICK_TOOLS = ['text', 'step'];
const PRIVATE_TOOLS = ['blur', 'spot', 'ocr']; // não enviam ponteiro

export function createOverlay({ canvas, video, stage, send, self, onShape, board }) {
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
  /** formas persistentes até limpar: id -> {kind,a,b,text,n,color} */
  const shapes = new Map();
  let zones = [];      // áreas borradas (só desenhadas para o apresentador)
  let drag = null;     // { kind, a, b }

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
    if (!video.classList.contains('on') || !vw || !vh) {
      // Quadro branco: página 16:9 fixa, para todos verem as mesmas proporções.
      if (board?.()) {
        const s = Math.min(w / 16, h / 9) * 0.96;
        return { x: (w - 16 * s) / 2, y: (h - 9 * s) / 2, w: 16 * s, h: 9 * s };
      }
      return { x: 0, y: 0, w, h };
    }
    const s = Math.min(w / vw, h / vh);
    const cw = vw * s, ch = vh * s;
    return { x: (w - cw) / 2, y: (h - ch) / 2, w: cw, h: ch };
  }

  function toNorm(e) {
    const b = canvas.getBoundingClientRect();
    const k = b.width / (canvas.clientWidth || 1) || 1; // compensa o zoom local
    const r = contentRect();
    return {
      x: ((e.clientX - b.left) / k - r.x) / r.w,
      y: ((e.clientY - b.top) / k - r.y) / r.h,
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
    if (drag) { drag.b = [x, y]; invalidate(); }
    if (PRIVATE_TOOLS.includes(tool)) return;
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
    } else if (DRAG_TOOLS.includes(tool)) {
      drag = { kind: tool, a: [x, y], b: [x, y] };
    } else if (CLICK_TOOLS.includes(tool)) {
      onShape?.(tool, [x, y], null, e);
    }
  });

  const endStroke = (e) => {
    if (drag) {
      const d = drag;
      drag = null;
      invalidate();
      if (e?.type === 'pointerup' && (Math.abs(d.a[0] - d.b[0]) > 0.01 || Math.abs(d.a[1] - d.b[1]) > 0.01)) onShape?.(d.kind, d.a, d.b, e);
    }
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

    // formas
    for (const s of shapes.values()) drawShape(target, s, X, Y, scale, r);
    // áreas borradas (contorno local) e prévia do arraste
    if (target === ctx) {
      for (const z of zones) drawZone(target, X(z.x), Y(z.y), z.w * r.w * scale, z.h * r.h * scale, scale, '#ff4d4d', 'borrado para todos');
      if (drag) {
        const x0 = Math.min(drag.a[0], drag.b[0]), y0 = Math.min(drag.a[1], drag.b[1]);
        const w = Math.abs(drag.a[0] - drag.b[0]), hh = Math.abs(drag.a[1] - drag.b[1]);
        if (drag.kind === 'blur') drawZone(target, X(x0), Y(y0), w * r.w * scale, hh * r.h * scale, scale, '#ff4d4d', 'borrar');
        else if (drag.kind === 'ocr') drawZone(target, X(x0), Y(y0), w * r.w * scale, hh * r.h * scale, scale, '#3dd6ff', 'copiar texto');
        else if (drag.kind === 'spot') drawZone(target, X(x0), Y(y0), w * r.w * scale, hh * r.h * scale, scale, '#c8ff3d', 'holofote');
        else drawShape(target, { kind: drag.kind, a: drag.a, b: drag.b, color }, X, Y, scale, r);
      }
    }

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

  function drawZone(c, x, y, w, hh, scale, col, label) {
    c.save();
    c.setLineDash([6 * scale, 5 * scale]);
    c.lineWidth = 2 * scale;
    c.strokeStyle = col;
    c.fillStyle = col + '22';
    c.fillRect(x, y, w, hh);
    c.strokeRect(x, y, w, hh);
    c.setLineDash([]);
    c.font = '600 ' + 11 * scale + 'px Inter, system-ui, sans-serif';
    c.fillStyle = col;
    c.fillText(label, x + 6 * scale, y + 15 * scale);
    c.restore();
  }

  function drawShape(c, s, X, Y, scale) {
    const ax = X(s.a[0]), ay = Y(s.a[1]);
    c.save();
    c.strokeStyle = s.color;
    c.fillStyle = s.color;
    c.lineWidth = 3.5 * scale;
    c.lineCap = 'round';
    c.lineJoin = 'round';
    if (s.kind === 'arrow' && s.b) {
      const bx = X(s.b[0]), by = Y(s.b[1]);
      const ang = Math.atan2(by - ay, bx - ax), hl = 16 * scale;
      c.beginPath(); c.moveTo(ax, ay); c.lineTo(bx, by); c.stroke();
      c.beginPath();
      c.moveTo(bx, by);
      c.lineTo(bx - hl * Math.cos(ang - 0.45), by - hl * Math.sin(ang - 0.45));
      c.lineTo(bx - hl * Math.cos(ang + 0.45), by - hl * Math.sin(ang + 0.45));
      c.closePath(); c.fill();
    } else if (s.kind === 'rect' && s.b) {
      const bx = X(s.b[0]), by = Y(s.b[1]);
      roundRect(c, Math.min(ax, bx), Math.min(ay, by), Math.abs(bx - ax), Math.abs(by - ay), 6 * scale);
      c.stroke();
    } else if (s.kind === 'text' && s.text) {
      c.font = '600 ' + 14 * scale + 'px Inter, system-ui, sans-serif';
      const lines = String(s.text).slice(0, 140).match(/.{1,28}(\s|$)/g) || [s.text];
      const lw = Math.max(...lines.map((l) => c.measureText(l.trim()).width));
      const pad = 10 * scale, lh = 19 * scale;
      c.shadowColor = 'rgba(0,0,0,.35)'; c.shadowBlur = 12 * scale;
      roundRect(c, ax, ay, lw + pad * 2, lines.length * lh + pad * 1.4, 8 * scale);
      c.fill();
      c.shadowBlur = 0;
      c.fillStyle = '#0a0a0b';
      lines.forEach((l, i) => c.fillText(l.trim(), ax + pad, ay + pad + 4 * scale + (i + 0.6) * lh));
    } else if (s.kind === 'step') {
      const rr = 14 * scale;
      c.shadowColor = s.color; c.shadowBlur = 10 * scale;
      c.beginPath(); c.arc(ax, ay, rr, 0, Math.PI * 2); c.fill();
      c.shadowBlur = 0;
      c.fillStyle = '#0a0a0b';
      c.font = '700 ' + 14 * scale + 'px Inter, system-ui, sans-serif';
      c.textAlign = 'center'; c.textBaseline = 'middle';
      c.fillText(String(s.n ?? ''), ax, ay + 0.5 * scale);
    }
    c.restore();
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
    clear() { strokes.clear(); shapes.clear(); pings.length = 0; invalidate(); },
    removePeer(id) { pointers.delete(id); invalidate(); },
    invalidate,
    isEmpty: () => !strokes.size && !pointers.size && !pings.length && !shapes.size,
    addShape(s) {
      if (!s || typeof s.id !== 'string' || !Array.isArray(s.a)) return;
      shapes.set(s.id, { kind: s.kind, a: s.a, b: s.b || null, text: s.text, n: s.n, color: typeof s.color === 'string' ? s.color : '#c8ff3d' });
      if (shapes.size > 200) shapes.delete(shapes.keys().next().value);
      invalidate();
    },
    setZones(z) { zones = z || []; invalidate(); },
    normFromEvent: toNorm,
    contentRect: () => contentRect(),
    /** Renderiza tinta/ponteiros num contexto externo do tamanho do vídeo (captura/gravação). */
    renderTo(target, w, h) { render(target, w, h, 1, { x: 0, y: 0, w, h }); },
    destroy() { cancelAnimationFrame(raf); },
  };
}
