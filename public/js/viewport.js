// Zoom e arraste locais (roda do mouse, pinça, arrastar) + holofote do apresentador.
// Transforma a camada que contém vídeo e anotações; cada pessoa tem seu próprio zoom.

const MIN = 1;
const MAX = 6;

export function createViewport({ stage, layer, content, canPan, onChange }) {
  // content(): retângulo do vídeo dentro do palco {x,y,w,h} (px, sem transformação)
  let s = 1, tx = 0, ty = 0;
  let spotOn = false;

  function clamp() {
    const W = stage.clientWidth, H = stage.clientHeight;
    s = Math.min(MAX, Math.max(MIN, s));
    tx = Math.min(0, Math.max(W - W * s, tx));
    ty = Math.min(0, Math.max(H - H * s, ty));
  }
  function apply(animate = false) {
    clamp();
    layer.style.transition = animate ? 'transform .6s cubic-bezier(.2,.8,.2,1)' : 'none';
    layer.style.transform = s === 1 ? '' : `translate(${tx}px, ${ty}px) scale(${s})`;
    stage.classList.toggle('zoomed', s > 1.001);
    onChange?.(s);
  }
  function zoomAt(px, py, factor) {
    const ns = Math.min(MAX, Math.max(MIN, s * factor));
    // mantém o ponto sob o cursor fixo
    tx = px - ((px - tx) / s) * ns;
    ty = py - ((py - ty) / s) * ns;
    s = ns;
    spotOn = false;
    apply();
  }
  const local = (e) => { const r = stage.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };

  stage.addEventListener('wheel', (e) => {
    if (e.target.closest('.dock, .panel, .popover, .poll, .replay, .bubbles, .req')) return;
    e.preventDefault();
    const [x, y] = local(e);
    zoomAt(x, y, Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0018)));
  }, { passive: false });

  // arrastar (quando ampliado) e pinça
  const pts = new Map();
  let pan = null;
  let pinch = null;
  stage.addEventListener('pointerdown', (e) => {
    if (e.target.closest('.dock, .panel, .popover, .poll, .replay, .bubbles, .req, button, input')) return;
    pts.set(e.pointerId, local(e));
    if (pts.size === 2) {
      const [a, b] = [...pts.values()];
      pinch = { d: Math.hypot(a[0] - b[0], a[1] - b[1]), s, cx: (a[0] + b[0]) / 2, cy: (a[1] + b[1]) / 2, tx, ty };
      pan = null;
      return;
    }
    if ((s > 1 && canPan()) || e.button === 1) {
      pan = { x: e.clientX, y: e.clientY, tx, ty };
      stage.setPointerCapture?.(e.pointerId);
      stage.classList.add('panning');
      e.preventDefault();
    }
  });
  stage.addEventListener('pointermove', (e) => {
    if (pts.has(e.pointerId)) pts.set(e.pointerId, local(e));
    if (pinch && pts.size === 2) {
      const [a, b] = [...pts.values()];
      const d = Math.hypot(a[0] - b[0], a[1] - b[1]);
      const ns = Math.min(MAX, Math.max(MIN, pinch.s * (d / pinch.d)));
      tx = pinch.cx - ((pinch.cx - pinch.tx) / pinch.s) * ns;
      ty = pinch.cy - ((pinch.cy - pinch.ty) / pinch.s) * ns;
      s = ns;
      spotOn = false;
      apply();
      return;
    }
    if (pan) {
      tx = pan.tx + (e.clientX - pan.x);
      ty = pan.ty + (e.clientY - pan.y);
      apply();
    }
  });
  const end = (e) => {
    pts.delete(e.pointerId);
    if (pts.size < 2) pinch = null;
    if (pan) { pan = null; stage.classList.remove('panning'); }
  };
  stage.addEventListener('pointerup', end);
  stage.addEventListener('pointercancel', end);
  stage.addEventListener('dblclick', (e) => {
    if (e.target.closest('.dock, .panel, .popover, .poll, .replay, .bubbles, button, input') || !canPan()) return;
    const [x, y] = local(e);
    if (s > 1) reset(true); else { zoomAt(x, y, 2.5); apply(true); }
  });
  new ResizeObserver(() => apply()).observe(stage);

  function reset(animate = true) { s = 1; tx = 0; ty = 0; spotOn = false; apply(animate); }

  /** Holofote: aproxima suavemente a área (coordenadas normalizadas do vídeo). */
  function spotlight(rect) {
    if (!rect) { if (spotOn) reset(true); return; }
    const c = content();
    const W = stage.clientWidth, H = stage.clientHeight;
    const rw = rect.w * c.w, rh = rect.h * c.h;
    s = Math.min(MAX, Math.max(MIN, Math.min(W / rw, H / rh) * 0.9));
    const cx = c.x + (rect.x + rect.w / 2) * c.w;
    const cy = c.y + (rect.y + rect.h / 2) * c.h;
    tx = W / 2 - cx * s;
    ty = H / 2 - cy * s;
    spotOn = true;
    apply(true);
  }

  return {
    reset,
    spotlight,
    zoomIn: () => zoomAt(stage.clientWidth / 2, stage.clientHeight / 2, 1.4),
    zoomOut: () => zoomAt(stage.clientWidth / 2, stage.clientHeight / 2, 1 / 1.4),
    get scale() { return s; },
    get spot() { return spotOn; },
  };
}
