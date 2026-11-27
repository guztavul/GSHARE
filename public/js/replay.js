// "Voltar 30s": quem assiste mantém um buffer local leve (960px, 12 fps) em
// segmentos de 10s e pode rever o trecho perdido sem afetar ninguém.

const SEG_MS = 10_000;
const KEEP = 4;          // ~30–40s
const FPS = 12;
const MAX_W = 960;

export function createReplay({ video, mount, onState }) {
  const canvas = document.createElement('canvas');
  const c = canvas.getContext('2d');
  let stream = null;
  let rec = null;
  let segs = [];         // [{ blob, start }]
  let drawTimer = 0;
  let rotTimer = 0;
  let active = false;
  let player = null;

  const mime = ['video/webm;codecs=vp8', 'video/webm', 'video/mp4'].find((m) => window.MediaRecorder?.isTypeSupported(m)) || '';
  const supported = !!window.MediaRecorder && !!canvas.captureStream;

  function draw() {
    if (document.hidden) return; // aba oculta: vídeo não decodifica; mantém o último quadro
    const vw = video.videoWidth, vh = video.videoHeight;
    if (!vw || !vh) return;
    const w = Math.min(MAX_W, vw), h = Math.round((w / vw) * vh);
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
    c.drawImage(video, 0, 0, w, h);
  }

  function startSegment() {
    if (!active) return;
    const chunks = [];
    const r = new MediaRecorder(stream, mime ? { mimeType: mime, videoBitsPerSecond: 900_000 } : undefined);
    const start = Date.now();
    r.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
    r.onstop = () => {
      if (chunks.length) segs.push({ blob: new Blob(chunks, { type: r.mimeType || 'video/webm' }), start });
      while (segs.length > KEEP) segs.shift();
    };
    r.start();
    const prev = rec;
    rec = r;
    if (prev && prev.state !== 'inactive') prev.stop();
  }

  function start() {
    if (!supported || active) return;
    active = true;
    segs = [];
    draw();
    stream = canvas.captureStream(FPS);
    drawTimer = setInterval(draw, 1000 / FPS);
    startSegment();
    rotTimer = setInterval(startSegment, SEG_MS);
    onState?.();
  }

  function stop() {
    active = false;
    clearInterval(drawTimer);
    clearInterval(rotTimer);
    if (rec && rec.state !== 'inactive') rec.stop();
    rec = null;
    stream?.getTracks().forEach((t) => t.stop());
    stream = null;
    segs = [];
    onState?.();
  }

  /** Abre o player com os últimos ~30s. */
  async function open() {
    if (!active) return false;
    // fecha o segmento atual para incluí-lo
    if (rec && rec.state !== 'inactive') {
      await new Promise((res) => { rec.addEventListener('stop', () => setTimeout(res, 0), { once: true }); rec.stop(); });
      rec = null;
      startSegment();
    }
    const list = segs.slice(-KEEP);
    if (!list.length) return false;
    close();
    player = document.createElement('div');
    player.className = 'replay';
    player.innerHTML = '<div class="replay-head"><span class="mono small">⟲ replay · últimos ~' + Math.round((Date.now() - list[0].start) / 1000) +
      's</span><button class="btn btn-primary" data-live>Voltar ao vivo</button></div><video playsinline controls autoplay muted></video>';
    mount.append(player);
    const v = player.querySelector('video');
    const urls = list.map((s) => URL.createObjectURL(s.blob));
    let i = 0;
    const play = () => { v.src = urls[i]; v.play().catch(() => {}); };
    v.addEventListener('ended', () => { if (++i < urls.length) play(); else close(); });
    player.querySelector('[data-live]').addEventListener('click', close);
    player._urls = urls;
    play();
    onState?.();
    return true;
  }

  function close() {
    if (!player) return;
    player._urls.forEach((u) => URL.revokeObjectURL(u));
    player.remove();
    player = null;
    onState?.();
  }

  return {
    supported,
    start,
    stop,
    open,
    close,
    get active() { return active; },
    get open_() { return !!player; },
  };
}
