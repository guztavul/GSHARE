// Recursos da sala que se plugam no app.js por ganchos:
// voz/câmera, zoom local, pausa/borrão, replay, momentos/resumo, mão levantada,
// enquetes, mapa de atenção, formas, arquivos P2P, tema, idioma e instalação (PWA).
import { createVoice } from './voice.js';
import { createViewport } from './viewport.js';
import { createPrivacy } from './privacy.js';
import { createReplay } from './replay.js';
import { t, getLang, setLang, LANGS } from './i18n.js';

export function createFeatures(app) {
  const { state, el, $, esc, icons } = app;
  const S = {
    speaking: new Set(),
    hands: [],
    poll: null,
    myVote: undefined,
    paused: false,        // espectador: transmissão pausada
    spot: null,
    heatOn: false,
    gazeShare: localStorage.getItem('gshare:gaze') !== '0',
    replayOn: localStorage.getItem('gshare:replay') !== '0' && !matchMedia('(pointer: coarse)').matches,
    stepN: 0,
    moments: [],
    chatLog: [],
    seen: new Map(),
    files: new Map(),     // fid -> {el, from, name}
    startedAt: Date.now(),
    install: null,
  };

  // ---------------------------------------------------------------- voz
  const voice = createVoice({
    send: (m) => app.wsSend(m),
    meId: () => state.me.id || '',
    peerIds: () => [...state.peers.values()].filter((p) => !p.away).map((p) => p.id),
    ice: () => state.config.iceServers,
    relay: () => state.relay && state.turn,
    onChange: () => { renderBubbles(); app.renderDock(); app.renderPeople(); },
    onSpeaking: (set) => { S.speaking = new Set([...set].map((id) => (id === 'me' ? state.me.id : id))); paintSpeaking(); },
    onLevels: (lv) => {
      for (const [id, v] of lv) {
        const sid = id === 'me' ? state.me.id : id;
        document.querySelectorAll('[data-sid="' + sid + '"]').forEach((n) => n.style.setProperty('--lvl', Math.min(1, v * 8).toFixed(2)));
      }
    },
    onFile: onFileProgress,
    toast: (txt, c) => app.toast(txt, c),
  });
  const canTalk = () => state.me.host || state.settings.voice !== false;

  function paintSpeaking() {
    document.querySelectorAll('[data-sid]').forEach((n) => n.classList.toggle('speaking', S.speaking.has(n.dataset.sid)));
  }

  // bolhas de câmera
  const bubbles = $('#bubbles');
  function bubble(id, track, name, mirror) {
    let b = bubbles.querySelector(`[data-bid="${id}"]`);
    if (!b) {
      b = document.createElement('div');
      b.className = 'bubble';
      b.dataset.bid = id;
      b.dataset.sid = id;
      b.innerHTML = '<video autoplay playsinline muted></video><span translate="no"></span>';
      bubbles.append(b);
    }
    const v = b.querySelector('video');
    if (v.srcObject?.getVideoTracks()[0] !== track) { v.srcObject = new MediaStream([track]); v.play().catch(() => {}); }
    v.classList.toggle('mirror', !!mirror);
    b.querySelector('span').textContent = name;
    b._seen = true;
  }
  function renderBubbles() {
    bubbles.querySelectorAll('.bubble').forEach((b) => { b._seen = false; });
    const mine = voice.localCam();
    if (mine) bubble(state.me.id || 'me', mine, state.me.name, true);
    for (const p of state.peers.values()) {
      const tr = voice.remoteCam(p.id);
      if (tr) bubble(p.id, tr, p.name, false);
    }
    bubbles.querySelectorAll('.bubble').forEach((b) => { if (!b._seen) b.remove(); });
    bubbles.hidden = !bubbles.children.length;
    paintSpeaking();
  }
  // arrastar as bolhas
  {
    let d = null;
    bubbles.addEventListener('pointerdown', (e) => {
      const r = bubbles.getBoundingClientRect(), p = bubbles.offsetParent.getBoundingClientRect();
      d = { x: e.clientX, y: e.clientY, l: r.left - p.left, t: r.top - p.top };
      bubbles.classList.add('dragging');
      bubbles.setPointerCapture(e.pointerId);
    });
    bubbles.addEventListener('pointermove', (e) => {
      if (!d) return;
      bubbles.style.left = d.l + e.clientX - d.x + 'px';
      bubbles.style.top = d.t + e.clientY - d.y + 'px';
      bubbles.style.bottom = 'auto';
    });
    bubbles.addEventListener('pointerup', () => {
      if (!d) return;
      d = null;
      bubbles.classList.remove('dragging');
      const p = bubbles.offsetParent.getBoundingClientRect(), r = bubbles.getBoundingClientRect();
      const m = 16;
      const left = r.left - p.left + r.width / 2 < p.width / 2 ? m : p.width - r.width - m;
      const top = r.top - p.top + r.height / 2 < p.height / 2 ? m + 56 : p.height - r.height - m - 80;
      bubbles.style.left = left + 'px';
      bubbles.style.top = Math.max(m, top) + 'px';
    });
  }

  // ---------------------------------------------------------------- zoom local
  const viewport = createViewport({
    stage: el.stage,
    layer: $('#viewport'),
    content: () => app.overlay().contentRect(),
    canPan: () => app.overlay().getTool() === 'none',
    onChange: (s) => {
      const z = $('#zoom-pill');
      z.hidden = s <= 1.001;
      z.querySelector('span').textContent = Math.round(s * 100) + '%';
      app.overlay()?.invalidate();
    },
  });
  $('#zoom-pill').addEventListener('click', () => viewport.reset());

  // ---------------------------------------------------------------- pausa / borrão (apresentador)
  const privacy = createPrivacy({
    source: () => state.localStream?.getVideoTracks()[0] || null,
    senders: () => [...state.pcs.values()].flatMap((pc) => pc.getSenders().filter((s) => s.track?.kind === 'video' || (s.track === null && s._gshareVideo))),
    onChange: () => { renderPaused(); renderMirror(); app.renderDock(); },
  });
  function renderPaused() {
    const b = $('#paused-badge');
    const mine = !!state.localStream && privacy.paused;
    b.hidden = !(mine || (S.paused && !state.localStream && state.presenter));
    b.textContent = mine ? t('⏸ Pausado — os outros veem a imagem congelada') : t('⏸ Transmissão pausada pelo apresentador');
  }
  // Miniatura "o que os outros veem" quando há borrão ou pausa.
  function renderMirror() {
    const m = $('#mirror');
    const show = !!state.localStream && (privacy.paused || privacy.zones.length > 0);
    m.hidden = !show;
    if (!show) { m.querySelector('video').srcObject = null; return; }
    m.classList.toggle('paused', privacy.paused);
    const out = privacy.output() || state.localStream.getVideoTracks()[0];
    const v = m.querySelector('video');
    if (v.srcObject?.getVideoTracks()[0] !== out) { v.srcObject = new MediaStream([out]); v.play().catch(() => {}); }
  }
  async function togglePause() {
    if (!state.localStream) return;
    await privacy.setPaused(!privacy.paused);
    app.wsSend({ t: 'paused', on: privacy.paused });
    app.toast(privacy.paused ? t('Transmissão pausada') : t('Transmissão retomada'), state.me.color);
  }

  // ---------------------------------------------------------------- replay (espectador)
  const replay = createReplay({ video: el.video, mount: el.stage, onState: () => app.renderDock() });
  function syncReplay() {
    const watching = !state.localStream && !!state.presenter && el.video.classList.contains('on');
    if (watching && S.replayOn) replay.start(); else replay.stop();
  }
  async function openReplay() {
    if (!replay.active) { app.toast(t('Replay disponível só enquanto você assiste'), 'var(--muted)'); return; }
    const ok = await replay.open();
    if (!ok) app.toast(t('Ainda não há trecho gravado'), 'var(--muted)');
  }

  // ---------------------------------------------------------------- mapa de atenção
  const heatCanvas = $('#heat');
  const GW = 48, GH = 27;
  const grid = new Float32Array(GW * GH);
  let heatTimer = 0;
  function heatTick() {
    const ctx = heatCanvas.getContext('2d');
    const dpr = Math.min(devicePixelRatio || 1, 2);
    const W = heatCanvas.clientWidth, H = heatCanvas.clientHeight;
    if (heatCanvas.width !== W * dpr) { heatCanvas.width = W * dpr; heatCanvas.height = H * dpr; }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    const r = app.overlay().contentRect();
    const cw = r.w / GW, ch = r.h / GH;
    for (let i = 0; i < grid.length; i++) {
      grid[i] *= 0.94;
      const v = grid[i];
      if (v < 0.05) continue;
      const x = r.x + ((i % GW) + 0.5) * cw, y = r.y + (Math.floor(i / GW) + 0.5) * ch;
      const rad = Math.max(cw, ch) * 2.2;
      const g = ctx.createRadialGradient(x, y, 0, x, y, rad);
      const a = Math.min(0.55, v / 6);
      g.addColorStop(0, `rgba(255,${Math.round(200 - Math.min(160, v * 25))},61,${a})`);
      g.addColorStop(1, 'rgba(255,77,77,0)');
      ctx.fillStyle = g;
      ctx.fillRect(x - rad, y - rad, rad * 2, rad * 2);
    }
  }
  function toggleHeat(force) {
    S.heatOn = force ?? !S.heatOn;
    heatCanvas.hidden = !S.heatOn;
    clearInterval(heatTimer);
    grid.fill(0);
    if (S.heatOn) heatTimer = setInterval(heatTick, 100);
    app.renderDock();
    if (force === undefined) app.toast(S.heatOn ? t('Mapa de atenção ligado') : t('Mapa de atenção desligado'), state.me.color);
  }
  // espectadores enviam onde o mouse está (anônimo, poucas vezes por segundo)
  let gazeAt = 0;
  el.stage.addEventListener('pointermove', (e) => {
    if (!S.gazeShare || !state.presenter || state.localStream || document.hidden) return;
    const now = performance.now();
    if (now - gazeAt < 250) return;
    gazeAt = now;
    const { x, y } = app.overlay().normFromEvent(e);
    if (x >= 0 && x <= 1 && y >= 0 && y <= 1) app.wsSend({ t: 'gaze', x: +x.toFixed(3), y: +y.toFixed(3) });
  });

  // ---------------------------------------------------------------- formas
  function onShape(kind, a, b, e) {
    const ov = app.overlay();
    if (kind === 'blur') {
      if (!state.localStream) return;
      const rect = normRect(a, b);
      privacy.addZone(rect).then((ok) => {
        ov.setZones(privacy.zones);
        app.toast(ok ? t('Área borrada para todos') : t('Borrar áreas exige Chrome ou Edge'), ok ? state.me.color : 'var(--danger)');
      });
      return;
    }
    if (kind === 'spot') {
      if (!state.localStream) return;
      app.wsSend({ t: 'spot', rect: normRect(a, b) });
      app.toast(t('Holofote enviado — tecla O desliga'), state.me.color);
      S.spot = true;
      return;
    }
    if (kind === 'text') { askText(a, e); return; }
    const shape = { id: `${state.me.id}-${Date.now().toString(36)}`, kind, a: round(a), b: b ? round(b) : null, color: ov.getColor() };
    if (kind === 'step') shape.n = ++S.stepN;
    ov.addShape(shape);
    app.wsSend({ t: 'shape', ...shape });
  }
  const round = (p) => [+p[0].toFixed(4), +p[1].toFixed(4)];
  function normRect(a, b) {
    const x = Math.max(0, Math.min(a[0], b[0])), y = Math.max(0, Math.min(a[1], b[1]));
    return { x, y, w: Math.min(1 - x, Math.abs(a[0] - b[0])), h: Math.min(1 - y, Math.abs(a[1] - b[1])) };
  }
  function askText(a, e) {
    const input = document.createElement('input');
    input.className = 'note-input';
    input.maxLength = 140;
    input.placeholder = t('Escreva e aperte Enter');
    input.style.left = e.clientX + 'px';
    input.style.top = e.clientY + 'px';
    document.body.append(input);
    input.focus();
    const done = (ok) => {
      const text = input.value.trim();
      input.remove();
      if (!ok || !text) return;
      const ov = app.overlay();
      const shape = { id: `${state.me.id}-${Date.now().toString(36)}`, kind: 'text', a: round(a), text, color: ov.getColor() };
      ov.addShape(shape);
      app.wsSend({ t: 'shape', ...shape });
    };
    input.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') done(true); if (ev.key === 'Escape') done(false); ev.stopPropagation(); });
    input.addEventListener('blur', () => done(true));
  }

  // ---------------------------------------------------------------- mão levantada
  const myHand = () => S.hands.includes(state.me.id);
  function toggleHand() { app.wsSend({ t: 'hand', up: !myHand() }); }

  // ---------------------------------------------------------------- enquetes
  const canPoll = () => state.me.host || (state.presenter && state.presenter === state.me.id);
  function openPollDialog() {
    if (!canPoll()) { app.toast(t('Só o anfitrião ou quem apresenta cria enquetes'), 'var(--muted)'); return; }
    $('#poll-q').value = '';
    $('#poll-opts').value = t('Sim') + '\n' + t('Não');
    $('#poll-dialog').showModal();
    setTimeout(() => $('#poll-q').focus(), 30);
  }
  $('#poll-form').addEventListener('submit', (e) => {
    if (e.submitter?.value !== 'ok') return;
    const q = $('#poll-q').value.trim();
    const opts = $('#poll-opts').value.split('\n').map((s) => s.trim()).filter(Boolean).slice(0, 6);
    if (!q || opts.length < 2) { e.preventDefault(); app.toast(t('Escreva a pergunta e pelo menos 2 opções'), 'var(--danger)'); return; }
    app.wsSend({ t: 'poll-create', q, opts });
  });
  function renderPoll() {
    const box = $('#poll');
    const p = S.poll;
    box.hidden = !p;
    if (!p) return;
    const total = p.counts.reduce((a, b) => a + b, 0);
    const mine = S.myVote;
    const manage = state.me.host || p.by === state.me.id;
    box.innerHTML = '<div class="poll-head"><span class="eyebrow mono">' + (p.open ? t('// enquete') : t('// enquete encerrada')) + '</span>' +
      (manage ? (p.open ? '<button class="icon-btn" data-poll="close" title="' + t('Encerrar') + '">' + icons.stop + '</button>' : '') +
        '<button class="icon-btn" data-poll="clear" title="' + t('Fechar') + '">✕</button>' : '') + '</div>' +
      '<h4 translate="no">' + esc(p.q) + '</h4>' +
      p.opts.map((o, i) => {
        const pct = total ? Math.round((p.counts[i] / total) * 100) : 0;
        return '<button class="poll-opt ' + (mine === i ? 'sel' : '') + '" data-vote="' + i + '" ' + (p.open ? '' : 'disabled') + '>' +
          '<span class="bar" style="width:' + pct + '%"></span><span class="lbl" translate="no">' + esc(o) + '</span><span class="pct">' + pct + '%</span></button>';
      }).join('') +
      '<p class="muted small">' + total + ' ' + (total === 1 ? t('voto') : t('votos')) + '</p>';
  }
  $('#poll').addEventListener('click', (e) => {
    const v = e.target.closest('[data-vote]');
    if (v && S.poll?.open) { S.myVote = +v.dataset.vote; app.wsSend({ t: 'vote', pollId: S.poll.id, option: S.myVote }); renderPoll(); return; }
    const a = e.target.closest('[data-poll]');
    if (a) app.wsSend({ t: 'poll-close', clear: a.dataset.poll === 'clear' });
  });

  // ---------------------------------------------------------------- momentos e resumo
  function pin() { app.wsSend({ t: 'moment' }); }
  function captureMoment(m) {
    let img = null;
    if (el.video.classList.contains('on') && el.video.videoWidth) {
      const comp = app.makeCompositor();
      comp.draw();
      const src = comp.canvas;
      const w = Math.min(1280, src.width), h = Math.round((w / src.width) * src.height);
      const c = document.createElement('canvas');
      c.width = w; c.height = h;
      c.getContext('2d').drawImage(src, 0, 0, w, h);
      img = c.toDataURL('image/jpeg', 0.8);
      el.stage.animate([{ boxShadow: 'inset 0 0 0 3px ' + m.color }, { boxShadow: 'none' }], { duration: 600 });
    }
    S.moments.push({ ts: m.ts, name: m.name, color: m.color, label: m.label, img });
    if (S.moments.length > 60) S.moments.shift();
    const who = m.from === state.me.id ? t('Você') : m.name;
    app.toast('📌 ' + who + ' ' + t('marcou um momento'), m.color);
    app.sysChat('📌 ' + who + ' ' + t('marcou um momento'));
  }
  function recap() {
    const fmt = (ts) => new Date(ts).toLocaleTimeString(getLang(), { hour: '2-digit', minute: '2-digit' });
    const people = [...S.seen.values()];
    const html = `<!doctype html><html lang="${getLang()}"><meta charset="utf-8"><title>GSHARE · ${esc(app.fmtCode(state.room))}</title>
<meta name="viewport" content="width=device-width,initial-scale=1">
<style>body{font:15px/1.55 system-ui,sans-serif;max-width:860px;margin:40px auto;padding:0 20px;color:#151517;background:#fafafa}
h1{letter-spacing:-.03em;margin:0}h2{margin:36px 0 12px;font-size:18px}.muted{color:#777}
.m{margin:0 0 22px;padding:14px;border:1px solid #e5e5e5;border-radius:14px;background:#fff}.m img{width:100%;border-radius:10px;display:block;margin-top:10px}
.dot{display:inline-block;width:9px;height:9px;border-radius:50%;margin-right:6px}.c{padding:6px 0;border-bottom:1px solid #eee}
.c b{margin-right:6px}code{font-family:ui-monospace,monospace}</style>
<h1>${esc(t('Resumo da sessão'))}</h1>
<p class="muted">${esc(t('Sala'))} <code>${esc(app.fmtCode(state.room))}</code> · ${new Date(S.startedAt).toLocaleString(getLang())} → ${fmt(Date.now())}</p>
<h2>${esc(t('Participantes'))} (${people.length})</h2>
<p>${people.map((p) => `<span class="dot" style="background:${esc(p.color)}"></span>${esc(p.name)}`).join(' &nbsp; ')}</p>
<h2>${esc(t('Momentos'))} (${S.moments.length})</h2>
${S.moments.map((m) => `<div class="m"><b><span class="dot" style="background:${esc(m.color)}"></span>${esc(m.name)}</b> <span class="muted">${fmt(m.ts)}</span>${m.label ? ' — ' + esc(m.label) : ''}${m.img ? `<img src="${m.img}" alt="">` : ''}</div>`).join('') || `<p class="muted">${esc(t('Nenhum momento marcado. Use 📌 (tecla N) durante a sessão.'))}</p>`}
<h2>${esc(t('Chat'))} (${S.chatLog.length})</h2>
${S.chatLog.map((c) => `<div class="c"><span class="muted">${fmt(c.ts)}</span> <b style="color:${esc(c.color)}">${esc(c.name)}</b>${esc(c.text)}</div>`).join('') || `<p class="muted">${esc(t('Sem mensagens.'))}</p>`}
</html>`;
    app.download(new Blob([html], { type: 'text/html' }), `gshare-resumo-${state.room}-${new Date().toISOString().slice(0, 10)}.html`);
    app.toast(t('Resumo baixado'), state.me.color);
  }

  // ---------------------------------------------------------------- arquivos P2P
  $('#file-input').addEventListener('change', (e) => {
    const f = e.target.files[0];
    e.target.value = '';
    if (!f) return;
    if (f.size > 512 * 1024 * 1024) { app.toast(t('Arquivo muito grande (máx. 512 MB)'), 'var(--danger)'); return; }
    voice.offerFile(f);
  });
  const fmtSize = (n) => (n > 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB');
  function fileCard(m) {
    const li = document.createElement('li');
    li.className = 'file-msg';
    const mine = m.from === state.me.id;
    li.innerHTML = '<div class="who" style="color:' + esc(m.color) + '" translate="no">' + esc(m.name) + '</div>' +
      '<div class="file-card"><span class="file-ic">' + icons.file + '</span><span class="file-meta"><b translate="no">' + esc(m.file) + '</b><small>' + fmtSize(m.size) + ' · P2P</small></span>' +
      (mine ? '<small class="muted">' + t('disponível enquanto você estiver na sala') + '</small>' : '<button class="btn btn-ghost" data-get>' + t('Baixar') + '</button>') +
      '</div><div class="file-prog" hidden><span></span></div>';
    if (!mine) {
      li.querySelector('[data-get]').addEventListener('click', (ev) => {
        ev.target.disabled = true;
        ev.target.textContent = t('Conectando…');
        S.files.set(m.fid, { li, name: m.file });
        voice.requestFile(m.from, m.fid);
      });
    }
    app.appendChatNode(li, m);
  }
  function onFileProgress(evt) {
    const f = S.files.get(evt.fid);
    if (!f) return;
    const bar = f.li.querySelector('.file-prog');
    bar.hidden = false;
    if (evt.done) {
      bar.querySelector('span').style.width = '100%';
      const btn = f.li.querySelector('[data-get]');
      btn.disabled = false;
      btn.textContent = t('Salvar de novo');
      btn.onclick = () => app.download(evt.blob, f.name);
      app.download(evt.blob, f.name);
      app.toast(t('Arquivo recebido'), state.me.color);
    } else {
      bar.querySelector('span').style.width = Math.round(evt.progress * 100) + '%';
      f.li.querySelector('[data-get]').textContent = Math.round(evt.progress * 100) + '%';
    }
  }

  // ---------------------------------------------------------------- tema, idioma, instalar
  function setTheme(th) {
    document.documentElement.dataset.theme = th;
    localStorage.setItem('gshare:theme', th);
    document.querySelector('meta[name=theme-color]')?.setAttribute('content', th === 'light' ? '#f6f6f3' : '#0a0a0b');
  }
  const toggleTheme = () => setTheme(document.documentElement.dataset.theme === 'light' ? 'dark' : 'light');
  function cycleLang() {
    const i = LANGS.indexOf(getLang());
    setLang(LANGS[(i + 1) % LANGS.length]);
    app.renderAll();
    app.toast(t('Idioma: Português'), state.me.color || 'var(--accent)');
  }
  window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); S.install = e; });
  async function install() {
    if (!S.install) { app.toast(t('Use o menu do navegador → Instalar app'), 'var(--muted)'); return; }
    S.install.prompt();
    await S.install.userChoice.catch(() => {});
    S.install = null;
  }

  // ---------------------------------------------------------------- aviso sonoro para o anfitrião
  let actx = null;
  function beep() {
    try {
      actx ||= new AudioContext();
      const o = actx.createOscillator(), g = actx.createGain();
      o.frequency.value = 880;
      g.gain.setValueAtTime(0.0001, actx.currentTime);
      g.gain.exponentialRampToValueAtTime(0.12, actx.currentTime + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, actx.currentTime + 0.35);
      o.connect(g).connect(actx.destination);
      o.start();
      o.stop(actx.currentTime + 0.4);
    } catch { /* sem áudio */ }
  }

  // ---------------------------------------------------------------- menus
  function presentMenu(qualityHtml) {
    const sw = (on) => '<span class="sw ' + (on ? 'on' : '') + '"></span>';
    return qualityHtml +
      '<hr/><h6>' + t('Privacidade da transmissão') + '</h6>' +
      '<button class="opt" data-f="pause"><span>' + t('Pausar (congelar imagem)') + '</span>' + sw(privacy.paused) + '</button>' +
      '<button class="opt" data-f="blur" ' + (privacy.supported ? '' : 'disabled') + '><span>' + t('Borrar uma área') + '</span><small>B</small></button>' +
      (privacy.zones.length ? '<button class="opt" data-f="unblur"><span>' + t('Remover áreas borradas') + '</span><small>' + privacy.zones.length + '</small></button>' : '') +
      (privacy.supported ? '' : '<p class="note">' + t('Borrar áreas exige Chrome ou Edge.') + '</p>') +
      '<hr/><h6>' + t('Atenção da plateia') + '</h6>' +
      '<button class="opt" data-f="spot"><span>' + t('Holofote (aproximar área para todos)') + '</span><small>O</small></button>' +
      '<button class="opt" data-f="heat"><span>' + t('Mapa de atenção') + '</span>' + sw(S.heatOn) + '</button>';
  }
  function moreMenu() {
    const watching = !state.localStream && !!state.presenter;
    const hasVideo = el.video.classList.contains('on');
    const row = (k, label, key, disabled) => '<button class="opt" data-f="' + k + '" ' + (disabled ? 'disabled' : '') + '><span>' + label + '</span>' + (key ? '<small>' + key + '</small>' : '') + '</button>';
    return '<h6>' + t('Sessão') + '</h6>' +
      row('moment', '📌 ' + t('Marcar momento'), 'N') +
      row('recap', t('Baixar resumo da sessão'), '') +
      (canPoll() ? row('poll', t('Criar enquete'), '') : '') +
      (watching ? row('replay', '⟲ ' + t('Voltar 30s'), '←', !replay.active) : '') +
      '<hr/><h6>' + t('Mídia') + '</h6>' +
      row('record', state.recorder ? t('Parar gravação') : t('Gravar (com anotações)'), 'R', !hasVideo && !state.recorder) +
      row('snap', t('Capturar imagem'), 'T', !hasVideo) +
      row('minipip', t('Mini sala flutuante'), 'U') +
      (hasVideo ? row('ocr', t('Copiar texto da tela'), 'Q') : '') +
      row('pip', 'Picture-in-picture', '', !hasVideo || !document.pictureInPictureEnabled) +
      (watching ? '<button class="opt" data-f="replay-toggle"><span>' + t('Buffer de replay') + '</span><span class="sw ' + (S.replayOn ? 'on' : '') + '"></span></button>' : '') +
      '<hr/><h6>' + t('Aparência') + '</h6>' +
      row('theme', document.documentElement.dataset.theme === 'light' ? t('Tema escuro') : t('Tema claro'), '') +
      row('lang', t('Idioma') + ': ' + getLang().toUpperCase(), '') +
      '<button class="opt" data-f="sound"><span>' + t('Sons da interface') + '</span><span class="sw ' + (app.ui()?.soundOn ? 'on' : '') + '"></span></button>' +
      '<button class="opt" data-f="ambient"><span>' + t('Brilho ambiente') + '</span><span class="sw ' + (app.ui()?.ambientOn ? 'on' : '') + '"></span></button>' +
      row('keys', t('Atalhos de teclado'), '?') +
      row('install', t('Instalar como app'), '');
  }
  function shapesMenu(penHtml) {
    const tool = app.overlay().getTool();
    const tools = [['pen', icons.pen, t('Caneta')], ['arrow', icons.arrow, t('Seta')], ['rect', icons.rect, t('Retângulo')], ['text', icons.note, t('Nota')], ['step', icons.step, t('Passo numerado')]];
    return '<h6>' + t('Ferramenta') + '</h6><div class="toolrow">' +
      tools.map(([k, ic, label]) => '<button class="toolbtn ' + (tool === k ? 'sel' : '') + '" data-tool="' + k + '" title="' + label + '">' + ic + '</button>').join('') +
      '</div>' + penHtml;
  }

  // Cliques em opções dos popovers deste módulo.
  el.popover.addEventListener('click', async (e) => {
    const tb = e.target.closest('[data-tool]');
    if (tb) {
      app.setToolDirect(tb.dataset.tool);
      el.popover.querySelectorAll('[data-tool]').forEach((b) => b.classList.toggle('sel', b === tb));
      if (tb.dataset.tool === 'step') S.stepN = 0;
      return;
    }
    const b = e.target.closest('[data-f]');
    if (!b || b.disabled) return;
    const k = b.dataset.f;
    const close = () => app.closePopover();
    const actions = {
      pause: async () => { await togglePause(); },
      blur: () => { close(); app.setToolDirect('blur'); app.toast(t('Arraste sobre a área que deve sair borrada'), state.me.color); },
      unblur: async () => { await privacy.clearZones(); app.overlay().setZones([]); close(); },
      spot: () => { close(); app.setToolDirect('spot'); app.toast(t('Arraste sobre a área para destacar'), state.me.color); },
      heat: () => { toggleHeat(); },
      moment: () => { close(); pin(); },
      recap: () => { close(); recap(); },
      poll: () => { close(); openPollDialog(); },
      replay: () => { close(); openReplay(); },
      'replay-toggle': () => { S.replayOn = !S.replayOn; localStorage.setItem('gshare:replay', S.replayOn ? '1' : '0'); syncReplay(); },
      record: () => { close(); app.toggleRecording(); },
      snap: () => { close(); app.snapshot(); },
      pip: () => { close(); app.togglePip(); },
      minipip: () => { close(); app.extras()?.openPip(); },
      ocr: () => { close(); app.extras()?.startOcr(); },
      theme: () => { toggleTheme(); },
      lang: () => { cycleLang(); },
      install: () => { close(); install(); },
      sound: () => { app.ui()?.toggleSound(); },
      ambient: () => { app.ui()?.toggleAmbient(); },
      keys: () => { close(); app.ui()?.shortcuts(); },
    };
    await actions[k]?.();
    // re-renderiza o popover aberto
    if (!el.popover.hidden && ['pause', 'heat', 'replay-toggle', 'theme', 'lang', 'sound', 'ambient'].includes(k)) {
      el.popover.innerHTML = el.popover.classList.contains('present') ? presentMenu(app.qualityMenu()) : moreMenu();
    }
  });

  // ---------------------------------------------------------------- API para o app.js
  return {
    voice, viewport, privacy, replay, onShape, t,

    onWelcome(m) {
      S.hands = m.hands || [];
      S.poll = m.poll || null;
      S.myVote = m.myVote;
      S.paused = !!m.paused;
      S.spot = m.spot || null;
      if (S.spot && !state.localStream) setTimeout(() => viewport.spotlight(S.spot), 400);
      for (const p of [state.me, ...state.peers.values()]) S.seen.set(p.id || 'me', { name: p.name, color: p.color });
      renderPoll();
      renderPaused();
      if (!canTalk()) voice.disableAll();
    },
    onMessage(m) {
      switch (m.t) {
        case 'talk': voice.handle(m.from, m.data); return true;
        case 'file-offer': fileCard(m); return true;
        case 'paused': S.paused = m.on; renderPaused(); return true;
        case 'spot': S.spot = m.rect; viewport.spotlight(m.rect); if (m.rect) app.toast(t('O apresentador destacou uma área — 0 volta'), 'var(--muted)'); return true;
        case 'gaze': {
          if (!S.heatOn) return true;
          const gx = Math.min(GW - 1, Math.floor(m.x * GW)), gy = Math.min(GH - 1, Math.floor(m.y * GH));
          grid[gy * GW + gx] += 1;
          return true;
        }
        case 'hands': {
          const before = new Set(S.hands);
          S.hands = m.list || [];
          const fresh = S.hands.filter((id) => !before.has(id) && id !== state.me.id);
          if (fresh.length && (state.me.host || state.presenter === state.me.id)) {
            const p = state.peers.get(fresh[0]);
            if (p) { app.toast('✋ ' + p.name + ' ' + t('levantou a mão'), p.color, 4000); app.sound('hand'); }
          }
          app.renderPeople();
          app.renderDock();
          return true;
        }
        case 'poll': {
          if (!S.poll || !m.poll || S.poll.id !== m.poll?.id) S.myVote = undefined;
          if (m.poll && (!S.poll || S.poll.id !== m.poll.id)) app.toast('📊 ' + t('Nova enquete'), 'var(--accent)');
          S.poll = m.poll;
          renderPoll();
          return true;
        }
        case 'moment': captureMoment(m); return true;
        case 'shape': app.overlay().addShape(m); return true;
        case 'knock': app.sound('knock'); return false;
        default: return false;
      }
    },
    onChat(m) {
      S.chatLog.push({ ts: m.ts, name: m.name, color: m.color, text: m.text });
      if (S.chatLog.length > 2000) S.chatLog.shift();
    },
    onPeerJoined(p) { S.seen.set(p.id, { name: p.name, color: p.color }); voice.peerJoined(p.id); },
    onPeerLeft(id) { voice.close(id); renderBubbles(); },
    onSettings(prev) {
      if (!canTalk() && (voice.micReady || voice.camOn)) { voice.disableAll(); app.toast(t('Microfone e câmera desativados pelo anfitrião'), 'var(--muted)'); }
    },
    onLeave() {
      voice.reset();
      replay.stop();
      replay.close();
      privacy.stop();
      viewport.reset(false);
      toggleHeat(false);
      S.poll = null; S.hands = []; S.paused = false; S.spot = null; S.moments = []; S.chatLog = []; S.seen.clear(); S.files.clear();
      S.startedAt = Date.now();
      renderPoll(); renderPaused(); renderBubbles();
    },
    onVideo() { syncReplay(); renderPaused(); if (!el.video.classList.contains('on')) viewport.reset(false); },
    onShareStart() { renderPaused(); },
    onShareStop() {
      privacy.stop();
      renderMirror();
      app.overlay().setZones([]);
      if (S.heatOn) toggleHeat(false);
      if (S.spot) { S.spot = null; }
      renderPaused();
    },
    async afterConnect(pc) {
      for (const s of pc.getSenders()) if (s.track?.kind === 'video') { s._gshareVideo = true; if (privacy.paused || privacy.zones.length) await privacy.applyTo(s); }
    },
    async onSourceChanged() { await privacy.sourceChanged(); },
    myHand,
    hands: () => S.hands,
    speaking: (id) => S.speaking.has(id),
    paintSpeaking,
    canTalk,

    dock() {
      const sharing = !!state.localStream;
      const tool = app.overlay().getTool();
      const talk = canTalk();
      return {
        present: sharing ? app.dockBtn({ id: 'present', icon: icons.sliders, tip: t('Apresentação: qualidade, pausa, borrar, holofote'), active: privacy.paused || privacy.zones.length > 0 || S.heatOn }) : '',
        media: app.dockBtn({ id: 'mic', icon: voice.micOn ? icons.mic : icons.micOff, tip: talk ? (voice.micOn ? t('Silenciar') : t('Ligar microfone')) + ' · M (' + t('segure Espaço para falar') + ')' : t('Desativado pelo anfitrião'), active: voice.micOn, disabled: !talk }) +
          app.dockBtn({ id: 'cam', icon: voice.camOn ? icons.cam : icons.camOff, tip: talk ? (voice.camOn ? t('Desligar câmera') : t('Ligar câmera')) : t('Desativado pelo anfitrião'), key: 'V', active: voice.camOn, disabled: !talk }),
        replay: !sharing && state.presenter && replay.supported ? app.dockBtn({ id: 'replay', icon: icons.replay, tip: t('Voltar 30s'), key: '←', disabled: !replay.active }) : '',
        hand: app.dockBtn({ id: 'hand', icon: icons.hand, tip: myHand() ? t('Baixar a mão') : t('Levantar a mão'), key: 'H', active: myHand() }),
        more: app.dockBtn({ id: 'more', icon: icons.more, tip: t('Mais: momentos, resumo, enquete, replay, gravar, tema, idioma') }),
        penActive: ['pen', 'arrow', 'rect', 'text', 'step'].includes(tool),
      };
    },
    actions: {
      present: (btn) => app.openPopover(btn, presentMenu(app.qualityMenu()), 'present'),
      mic: () => voice.setMic(!voice.micOn),
      cam: () => voice.setCam(!voice.camOn),
      hand: toggleHand,
      replay: () => openReplay(),
      more: (btn) => app.openPopover(btn, moreMenu(), 'more'),
    },
    shapesMenu,
    peopleExtras(p) {
      const hand = S.hands.includes(p.me ? state.me.id : p.id);
      const mic = p.me ? voice.micOn : p.mic;
      const cam = p.me ? voice.camOn : p.cam;
      return (hand ? '<span class="pbadge" title="' + t('mão levantada') + '">✋</span>' : '') +
        (mic ? '<span class="pbadge" title="' + t('microfone ligado') + '">' + icons.mic + '</span>' : '') +
        (cam ? '<span class="pbadge" title="' + t('câmera ligada') + '">' + icons.cam + '</span>' : '');
    },
    peopleActs(p) {
      if (p.me || !S.hands.includes(p.id) || !(state.me.host || state.presenter === state.me.id)) return '';
      return '<button class="icon-btn" data-pa="lower" data-id="' + esc(p.id) + '" title="' + t('Baixar a mão') + '">✋</button>';
    },
    lowerHand(id) { app.wsSend({ t: 'lower-hand', id }); },
    securityRows(row) { return row('voice', t('Microfone e câmera dos participantes'), state.settings.voice !== false); },
    privacyRows(sw) {
      return '<button class="opt" data-gaze><span>' + t('Enviar minha atenção (anônimo)') + '</span>' + sw(S.gazeShare) + '</button>' +
        '<p class="note">' + t('Onde seu mouse está sobre a tela vai, sem nome, para o mapa de atenção do apresentador.') + '</p>';
    },
    toggleGaze() { S.gazeShare = !S.gazeShare; localStorage.setItem('gshare:gaze', S.gazeShare ? '1' : '0'); },

    keydown(e, k) {
      if (e.key === ' ' && !e.repeat && canTalk() && !voice.micOn) { e.preventDefault(); voice.pttDown(); return true; }
      if (e.key === 'ArrowLeft' && !state.localStream && state.presenter) { e.preventDefault(); openReplay(); return true; }
      const map = {
        m: () => canTalk() && voice.setMic(!voice.micOn),
        v: () => canTalk() && voice.setCam(!voice.camOn),
        h: toggleHand,
        n: pin,
        x: () => state.localStream && togglePause(),
        b: () => { if (state.localStream) { app.setToolDirect('blur'); app.toast(t('Arraste sobre a área que deve sair borrada'), state.me.color); } },
        o: () => {
          if (!state.localStream) return;
          if (S.spot) { app.wsSend({ t: 'spot', rect: null }); S.spot = null; app.toast(t('Holofote desligado'), state.me.color); }
          else { app.setToolDirect('spot'); app.toast(t('Arraste sobre a área para destacar'), state.me.color); }
        },
        g: () => state.localStream && toggleHeat(),
        0: () => viewport.reset(),
        '+': () => viewport.zoomIn(),
        '=': () => viewport.zoomIn(),
        '-': () => viewport.zoomOut(),
      };
      if (map[k]) { e.preventDefault(); map[k](); return true; }
      return false;
    },
    keyup(e) { if (e.key === ' ') voice.pttUp(); },

    commands() {
      const I = icons;
      return [
        { label: () => (voice.micOn ? t('Silenciar microfone') : t('Ligar microfone')), icon: I.mic, key: 'M', when: canTalk, run: () => voice.setMic(!voice.micOn) },
        { label: () => (voice.camOn ? t('Desligar câmera') : t('Ligar câmera')), icon: I.cam, key: 'V', when: canTalk, run: () => voice.setCam(!voice.camOn) },
        { label: () => (myHand() ? t('Baixar a mão') : t('Levantar a mão')), icon: I.hand, key: 'H', run: toggleHand },
        { label: () => t('Marcar momento'), icon: I.pin, key: 'N', run: pin },
        { label: () => t('Baixar resumo da sessão'), icon: I.download, run: recap },
        { label: () => t('Criar enquete'), icon: I.poll, when: canPoll, run: openPollDialog },
        { label: () => t('Voltar 30s'), icon: I.replay, key: '←', when: () => !state.localStream && !!state.presenter, run: openReplay },
        { label: () => (privacy.paused ? t('Retomar transmissão') : t('Pausar transmissão')), icon: I.pause, key: 'X', when: () => !!state.localStream, run: togglePause },
        { label: () => t('Borrar uma área'), icon: I.blur, key: 'B', when: () => !!state.localStream && privacy.supported, run: () => app.setToolDirect('blur') },
        { label: () => t('Holofote'), icon: I.spot, key: 'O', when: () => !!state.localStream, run: () => app.setToolDirect('spot') },
        { label: () => t('Mapa de atenção'), icon: I.heat, key: 'G', when: () => !!state.localStream, run: () => toggleHeat() },
        { label: () => t('Resetar zoom'), icon: I.expand, key: '0', run: () => viewport.reset() },
        { label: () => t('Enviar arquivo'), icon: I.file, run: () => $('#file-input').click() },
        { label: () => (document.documentElement.dataset.theme === 'light' ? t('Tema escuro') : t('Tema claro')), icon: I.sun, run: toggleTheme },
        { label: () => t('Trocar idioma'), icon: I.globe, run: cycleLang },
        { label: () => t('Instalar como app'), icon: I.download, run: install },
      ];
    },
    setTheme,
    toggleTheme,
    cycleLang,
  };
}
