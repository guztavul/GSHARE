// Privacidade do apresentador:
// - Pausar: congela a imagem para todos (o envio de quadros para; o último fica na tela).
// - Áreas borradas: regiões escolhidas saem ilegíveis ANTES de sair do computador
//   (processamento quadro a quadro com Insertable Streams — Chrome/Edge).

const DOWNSCALE = 28; // quanto maior, mais ilegível

export function createPrivacy({ source, senders, onChange }) {
  // source(): MediaStreamTrack de vídeo original; senders(): RTCRtpSender[] de vídeo da tela
  const supported = 'MediaStreamTrackProcessor' in window && 'MediaStreamTrackGenerator' in window;
  let zones = [];      // [{x,y,w,h}] normalizados
  let paused = false;
  let pipe = null;     // { src, gen, abort }

  function buildPipe() {
    const src = source();
    if (!supported || !src) return null;
    if (pipe && pipe.src === src) return pipe;
    destroyPipe();
    const proc = new MediaStreamTrackProcessor({ track: src });
    const gen = new MediaStreamTrackGenerator({ kind: 'video' });
    gen.contentHint = src.contentHint;
    const oc = new OffscreenCanvas(2, 2);
    const octx = oc.getContext('2d');
    const small = new OffscreenCanvas(2, 2);
    const sctx = small.getContext('2d');
    const abort = new AbortController();
    const ts = new TransformStream({
      transform(frame, ctrl) {
        if (!zones.length) { ctrl.enqueue(frame); return; }
        const w = frame.displayWidth, h = frame.displayHeight;
        if (oc.width !== w || oc.height !== h) { oc.width = w; oc.height = h; }
        octx.drawImage(frame, 0, 0, w, h);
        for (const z of zones) {
          const sx = Math.max(0, z.x * w), sy = Math.max(0, z.y * h);
          const sw = Math.min(w - sx, z.w * w), sh = Math.min(h - sy, z.h * h);
          if (sw < 2 || sh < 2) continue;
          const tw = Math.max(1, Math.round(sw / DOWNSCALE)), th = Math.max(1, Math.round(sh / DOWNSCALE));
          if (small.width !== tw || small.height !== th) { small.width = tw; small.height = th; }
          sctx.drawImage(frame, sx, sy, sw, sh, 0, 0, tw, th);
          octx.imageSmoothingEnabled = true;
          octx.imageSmoothingQuality = 'high';
          octx.drawImage(small, 0, 0, tw, th, sx, sy, sw, sh);
        }
        const out = new VideoFrame(oc, { timestamp: frame.timestamp });
        frame.close();
        ctrl.enqueue(out);
      },
    });
    proc.readable.pipeThrough(ts, { signal: abort.signal }).pipeTo(gen.writable, { signal: abort.signal }).catch(() => {});
    pipe = { src, gen, abort };
    return pipe;
  }
  function destroyPipe() {
    if (!pipe) return;
    pipe.abort.abort();
    pipe.gen.stop?.();
    pipe = null;
  }

  /** Track que deve sair para os espectadores agora (null = pausado). */
  function output() {
    if (paused) return null;
    const src = source();
    if (!src) return null;
    if (zones.length || (pipe && pipe.src === src)) return buildPipe()?.gen || src;
    return src;
  }
  async function apply() {
    const t = output();
    for (const s of senders()) await s.replaceTrack(t).catch(() => {});
    onChange?.();
  }

  return {
    supported,
    get paused() { return paused; },
    get zones() { return zones; },
    output,
    apply,
    applyTo: async (sender) => { await sender.replaceTrack(output()).catch(() => {}); },
    async setPaused(on) { paused = !!on; await apply(); },
    async addZone(r) {
      if (!supported) return false;
      zones = [...zones, r].slice(-12);
      await apply();
      return true;
    },
    async clearZones() { zones = []; await apply(); },
    /** Fonte mudou (trocar janela) ou transmissão parou. */
    async sourceChanged() { if (pipe && pipe.src !== source()) destroyPipe(); await apply(); },
    stop() { destroyPipe(); zones = []; paused = false; },
  };
}
