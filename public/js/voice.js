// Voz, câmera e arquivos entre todos os participantes (malha P2P separada da tela).
// Usa o padrão "perfect negotiation" para que qualquer lado possa ligar/desligar
// mídia a qualquer momento sem conflito de ofertas.

const CHUNK = 16 * 1024;
const MAX_RECV = 512 * 1024 * 1024;
const SPEAK_LEVEL = 0.035;

export function createVoice(ctx) {
  // ctx: { send(msg), meId(), peerIds(), ice(), relay(), onChange(), onSpeaking(Set), onFile(evt), toast(text,color) }
  const sessions = new Map(); // peerId -> { pc, polite, makingOffer, ignoreOffer, stream, audio, senders }
  const local = { mic: null, cam: null, stream: new MediaStream(), micLive: false, ptt: false };
  const files = new Map();    // fid -> File (ofertas minhas)
  const audioBox = document.createElement('div');
  audioBox.hidden = true;
  document.body.append(audioBox);

  // ---------------- conexões ----------------
  function session(pid) {
    let s = sessions.get(pid);
    if (s) return s;
    const pc = new RTCPeerConnection({
      iceServers: ctx.ice(),
      bundlePolicy: 'max-bundle',
      iceTransportPolicy: ctx.relay() ? 'relay' : 'all',
    });
    s = { pc, polite: ctx.meId() > pid, makingOffer: false, ignoreOffer: false, stream: new MediaStream(), audio: null, senders: {} };
    sessions.set(pid, s);

    pc.onnegotiationneeded = async () => {
      try {
        s.makingOffer = true;
        await pc.setLocalDescription();
        signal(pid, { description: pc.localDescription });
      } catch { /* nova tentativa virá */ } finally { s.makingOffer = false; }
    };
    pc.onicecandidate = (e) => { if (e.candidate) signal(pid, { candidate: e.candidate }); };
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'failed') pc.restartIce?.();
    };
    pc.ontrack = (e) => {
      const tr = e.track;
      s.stream.getTracks().filter((t) => t.kind === tr.kind).forEach((t) => s.stream.removeTrack(t));
      s.stream.addTrack(tr);
      tr.onunmute = () => ctx.onChange();
      tr.onmute = () => ctx.onChange();
      tr.onended = () => { s.stream.removeTrack(tr); ctx.onChange(); };
      if (tr.kind === 'audio') attachAudio(pid, s);
      ctx.onChange();
    };
    pc.ondatachannel = (e) => receiveFile(pid, e.channel);

    if (local.mic) s.senders.audio = pc.addTrack(local.mic, local.stream);
    if (local.cam) s.senders.video = pc.addTrack(local.cam, local.stream);
    return s;
  }

  function signal(pid, data, file = false) {
    ctx.send({ t: 'talk', to: pid, data, file: file || undefined });
  }

  async function handle(from, data) {
    if (!data) return;
    if (data.fileReq) { serveFile(from, data.fileReq); return; }
    const s = session(from);
    const pc = s.pc;
    try {
      if (data.description) {
        const d = data.description;
        const collision = d.type === 'offer' && (s.makingOffer || pc.signalingState !== 'stable');
        s.ignoreOffer = !s.polite && collision;
        if (s.ignoreOffer) return;
        await pc.setRemoteDescription(d);
        if (d.type === 'offer') {
          await pc.setLocalDescription();
          signal(from, { description: pc.localDescription });
        }
      } else if (data.candidate) {
        try { await pc.addIceCandidate(data.candidate); } catch (err) { if (!s.ignoreOffer) throw err; }
      }
    } catch (err) { console.warn('talk', err); }
  }

  function attachAudio(pid, s) {
    if (!s.audio) {
      s.audio = document.createElement('audio');
      s.audio.autoplay = true;
      audioBox.append(s.audio);
    }
    s.audio.srcObject = new MediaStream(s.stream.getAudioTracks());
    s.audio.play().catch(() => {});
    watchLevel(pid, s.audio.srcObject);
  }

  function close(pid) {
    const s = sessions.get(pid);
    if (!s) return;
    s.pc.close();
    s.audio?.remove();
    sessions.delete(pid);
    meters.delete(pid);
    ctx.onChange();
  }

  /** Garante sessão com todos (quando passo a enviar mídia). */
  function ensureAll() { for (const pid of ctx.peerIds()) session(pid); }

  async function setTrack(kind, track) {
    for (const s of sessions.values()) {
      const sender = s.senders[kind];
      if (sender) await sender.replaceTrack(track).catch(() => {});
      else if (track) s.senders[kind] = s.pc.addTrack(track, local.stream);
    }
  }

  // ---------------- microfone ----------------
  async function acquireMic() {
    if (local.mic) return local.mic;
    const ms = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
    local.mic = ms.getAudioTracks()[0];
    local.stream.addTrack(local.mic);
    ensureAll();
    await setTrack('audio', local.mic);
    watchLevel('me', new MediaStream([local.mic]));
    return local.mic;
  }

  async function setMic(on) {
    try {
      if (on) {
        await acquireMic();
        local.mic.enabled = true;
        local.micLive = true;
      } else {
        local.micLive = false;
        if (local.mic) {
          await setTrack('audio', null);
          local.mic.stop();
          local.stream.removeTrack(local.mic);
          local.mic = null;
          meters.delete('me');
        }
      }
    } catch {
      ctx.toast('Permissão de microfone negada', 'var(--danger)');
      local.micLive = false;
    }
    announce();
    ctx.onChange();
  }

  // Aperte para falar: liga enquanto a tecla estiver pressionada.
  async function pttDown() {
    if (local.micLive || local.ptt) return;
    local.ptt = true;
    try { await acquireMic(); } catch { local.ptt = false; ctx.toast('Permissão de microfone negada', 'var(--danger)'); return; }
    if (local.ptt) { local.mic.enabled = true; announce(); ctx.onChange(); }
  }
  function pttUp() {
    if (!local.ptt) return;
    local.ptt = false;
    if (local.mic && !local.micLive) local.mic.enabled = false;
    announce();
    ctx.onChange();
  }

  // ---------------- câmera ----------------
  async function setCam(on) {
    try {
      if (on && !local.cam) {
        const ms = await navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 360 }, height: { ideal: 360 }, frameRate: { ideal: 24 }, facingMode: 'user' } });
        local.cam = ms.getVideoTracks()[0];
        local.cam.contentHint = 'motion';
        local.stream.addTrack(local.cam);
        ensureAll();
        await setTrack('video', local.cam);
      } else if (!on && local.cam) {
        await setTrack('video', null);
        local.cam.stop();
        local.stream.removeTrack(local.cam);
        local.cam = null;
      }
    } catch {
      ctx.toast('Permissão de câmera negada', 'var(--danger)');
    }
    announce();
    ctx.onChange();
  }

  const micActive = () => !!local.mic && local.mic.enabled && (local.micLive || local.ptt);
  function announce() { ctx.send({ t: 'media', mic: micActive(), cam: !!local.cam }); }

  // ---------------- quem está falando ----------------
  let actx = null;
  const meters = new Map(); // id -> { analyser, buf }
  function watchLevel(id, stream) {
    try {
      actx ||= new (window.AudioContext || window.webkitAudioContext)();
      if (actx.state === 'suspended') actx.resume().catch(() => {});
      const src = actx.createMediaStreamSource(stream);
      const an = actx.createAnalyser();
      an.fftSize = 512;
      src.connect(an);
      meters.set(id, { an, buf: new Float32Array(an.fftSize) });
    } catch { /* sem Web Audio */ }
  }
  let lastKey = '';
  setInterval(() => {
    const speaking = new Set();
    const levels = new Map();
    for (const [id, m] of meters) {
      if (id === 'me' && !micActive()) continue;
      m.an.getFloatTimeDomainData(m.buf);
      let sum = 0;
      for (let i = 0; i < m.buf.length; i++) sum += m.buf[i] * m.buf[i];
      const rms = Math.sqrt(sum / m.buf.length);
      levels.set(id, rms);
      if (rms > SPEAK_LEVEL) speaking.add(id);
    }
    if (levels.size) ctx.onLevels?.(levels);
    const key = [...speaking].sort().join(',');
    if (key !== lastKey) { lastKey = key; ctx.onSpeaking(speaking); }
  }, 150);
  document.addEventListener('pointerdown', () => { if (actx?.state === 'suspended') actx.resume().catch(() => {}); }, { capture: true });

  // ---------------- arquivos P2P ----------------
  function offerFile(file) {
    const fid = Math.random().toString(36).slice(2, 12);
    files.set(fid, file);
    ctx.send({ t: 'file-offer', fid, file: file.name, size: file.size, mime: file.type || 'application/octet-stream' });
    return fid;
  }
  function requestFile(from, fid) {
    session(from); // garante conexão para o canal de dados chegar
    signal(from, { fileReq: fid }, true);
  }
  function serveFile(to, fid) {
    const file = files.get(fid);
    if (!file) return;
    const s = session(to);
    const dc = s.pc.createDataChannel('f:' + fid, { ordered: true });
    dc.binaryType = 'arraybuffer';
    dc.bufferedAmountLowThreshold = 1024 * 1024;
    dc.onopen = async () => {
      dc.send(JSON.stringify({ name: file.name, size: file.size, mime: file.type }));
      let off = 0;
      while (off < file.size && dc.readyState === 'open') {
        if (dc.bufferedAmount > 4 * 1024 * 1024) {
          await new Promise((r) => { dc.onbufferedamountlow = r; });
          continue;
        }
        const buf = await file.slice(off, off + CHUNK).arrayBuffer();
        dc.send(buf);
        off += buf.byteLength;
      }
      if (dc.readyState === 'open') dc.send('EOF');
    };
  }
  function receiveFile(from, dc) {
    if (!dc.label.startsWith('f:')) return;
    const fid = dc.label.slice(2);
    dc.binaryType = 'arraybuffer';
    let meta = null;
    const parts = [];
    let got = 0;
    dc.onmessage = (e) => {
      if (typeof e.data === 'string') {
        if (e.data === 'EOF') {
          const blob = new Blob(parts, { type: meta?.mime || 'application/octet-stream' });
          ctx.onFile({ fid, from, done: true, blob, name: meta?.name || 'arquivo' });
          dc.close();
          return;
        }
        try { meta = JSON.parse(e.data); } catch { dc.close(); }
        return;
      }
      got += e.data.byteLength;
      if (got > MAX_RECV || (meta && got > meta.size)) { dc.close(); return; }
      parts.push(e.data);
      ctx.onFile({ fid, from, progress: meta?.size ? got / meta.size : 0 });
    };
  }

  function reset() {
    for (const pid of [...sessions.keys()]) close(pid);
    local.mic?.stop(); local.cam?.stop();
    local.mic = null; local.cam = null; local.micLive = false; local.ptt = false;
    local.stream = new MediaStream();
    meters.clear();
    files.clear();
  }

  return {
    handle,
    close,
    reset,
    setMic,
    setCam,
    pttDown,
    pttUp,
    offerFile,
    requestFile,
    /** Chamar quando alguém entra: se estou enviando mídia, conecta com essa pessoa. */
    peerJoined(pid) { if (local.mic || local.cam) session(pid); },
    get micOn() { return micActive(); },
    get micReady() { return !!local.mic; },
    get camOn() { return !!local.cam; },
    localCam: () => local.cam,
    remoteCam(pid) { const s = sessions.get(pid); const t = s?.stream.getVideoTracks()[0]; return t && t.readyState === 'live' && !t.muted ? t : null; },
    disableAll() { if (local.micLive || local.mic) setMic(false); if (local.cam) setCam(false); },
  };
}
