// Fundo interativo da landing: grade de pontos que reage ao cursor.
export function startField(canvas) {
  const ctx = canvas.getContext('2d');
  const GAP = 28;
  const RADIUS = 170;
  let w = 0, h = 0, dpr = 1, raf = 0, running = true;
  const mouse = { x: -9999, y: -9999, tx: -9999, ty: -9999 };
  let t = 0;

  function resize() {
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    w = canvas.clientWidth; h = canvas.clientHeight;
    canvas.width = w * dpr; canvas.height = h * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  function frame() {
    if (!running) return;
    t += 0.008;
    mouse.x += (mouse.tx - mouse.x) * 0.12;
    mouse.y += (mouse.ty - mouse.y) * 0.12;
    ctx.clearRect(0, 0, w, h);
    const light = document.documentElement.dataset.theme === 'light';
    const acc = light ? '79,122,0' : '200,255,61';
    const base = light ? '10,10,11' : '255,255,255';
    for (let y = GAP / 2; y < h; y += GAP) {
      for (let x = GAP / 2; x < w; x += GAP) {
        const dx = x - mouse.x, dy = y - mouse.y;
        const d = Math.hypot(dx, dy);
        const k = Math.max(0, 1 - d / RADIUS);
        const wave = (Math.sin(x * 0.012 + t * 2) + Math.cos(y * 0.014 - t)) * 0.5;
        const push = k * k * 14;
        const px = x + (d ? (dx / d) * push : 0);
        const py = y + (d ? (dy / d) * push : 0);
        const r = 0.8 + k * 2.2 + Math.max(0, wave) * 0.35;
        ctx.fillStyle = k > 0.02
          ? `rgba(${acc},${0.15 + k * 0.85})`
          : `rgba(${base},${0.07 + Math.max(0, wave) * 0.05})`;
        ctx.beginPath();
        ctx.arc(px, py, r, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    raf = requestAnimationFrame(frame);
  }

  const onMove = (e) => { mouse.tx = e.clientX; mouse.ty = e.clientY; };
  const onLeave = () => { mouse.tx = -9999; mouse.ty = -9999; };
  window.addEventListener('resize', resize);
  window.addEventListener('pointermove', onMove);
  document.addEventListener('pointerleave', onLeave);
  resize();
  frame();

  return () => {
    running = false;
    cancelAnimationFrame(raf);
    window.removeEventListener('resize', resize);
    window.removeEventListener('pointermove', onMove);
    document.removeEventListener('pointerleave', onLeave);
  };
}
