// Camada visual/UX: modo foco, brilho ambiente, chat flutuante, sons, tour,
// folha de atalhos, cor de destaque da sala, transições, gesto do painel no
// celular, demonstração animada da landing e código em caixinhas.
import { t } from './i18n.js';

const ACCENTS = {
  lime: ['#c8ff3d', '#4f7a00', '200,255,61'],
  cyan: ['#3dd6ff', '#00739e', '61,214,255'],
  pink: ['#ff6b9d', '#b8285d', '255,107,157'],
  orange: ['#ffb13d', '#a35c00', '255,177,61'],
};

export function createUI(app) {
  const { state, el, $, esc } = app;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;

  // ------------------------------------------------------------ sons
  let soundOn = localStorage.getItem('gshare:sound') !== '0';
  let actx = null;
  const NOTES = {
    join: [[660, 0], [880, 0.09]],
    leave: [[740, 0], [520, 0.1]],
    pop: [[1320, 0]],
    hand: [[880, 0], [1175, 0.11], [1568, 0.22]],
    knock: [[988, 0], [740, 0.16]],
    tick: [[1600, 0]],
  };
  function sound(kind) {
    if (!soundOn || !NOTES[kind]) return;
    try {
      actx ||= new AudioContext();
      if (actx.state === 'suspended') actx.resume().catch(() => {});
      const t0 = actx.currentTime + 0.01;
      for (const [f, dt] of NOTES[kind]) {
        const o = actx.createOscillator(), g = actx.createGain();
        o.type = 'sine';
        o.frequency.value = f;
        g.gain.setValueAtTime(0.0001, t0 + dt);
        g.gain.exponentialRampToValueAtTime(kind === 'tick' ? 0.025 : 0.06, t0 + dt + 0.015);
        g.gain.exponentialRampToValueAtTime(0.0001, t0 + dt + 0.18);
        o.connect(g).connect(actx.destination);
        o.start(t0 + dt);
        o.stop(t0 + dt + 0.2);
      }
    } catch { /* sem áudio */ }
  }
  function toggleSound() {
    soundOn = !soundOn;
    localStorage.setItem('gshare:sound', soundOn ? '1' : '0');
    if (soundOn) sound('pop');
  }

  // ------------------------------------------------------------ modo foco
  let idleTimer = 0;
  const busy = () => !el.video.classList.contains('on') || state.panelOpen || !el.popover.hidden || state.waiting ||
    !!document.querySelector('dialog[open], .tour, .replay, .note-input') || el.dock.matches(':hover') || document.querySelector('.topbar:hover');
  function goIdle() {
    if (busy()) { idleTimer = setTimeout(goIdle, 3000); return; }
    el.room.classList.add('idle');
  }
  function wake() {
    if (el.room.classList.contains('idle')) el.room.classList.remove('idle');
    clearTimeout(idleTimer);
    idleTimer = setTimeout(goIdle, 3000);
  }
  ['pointermove', 'pointerdown', 'keydown', 'wheel', 'touchstart'].forEach((ev) => el.room.addEventListener(ev, wake, { passive: true }));

  // ------------------------------------------------------------ brilho ambiente
  const amb = $('#ambient');
  const actx2 = amb.getContext('2d', { willReadFrequently: false });
  amb.width = 32; amb.height = 18;
  let ambTimer = 0;
  let ambOn = false;
  let ambPref = localStorage.getItem('gshare:ambient') !== '0';
  function ambient(on) {
    clearInterval(ambTimer);
    amb.classList.toggle('on', on);
    if (!on) return;
    ambTimer = setInterval(() => {
      if (document.hidden || !el.video.videoWidth) return;
      try { actx2.drawImage(el.video, 0, 0, 32, 18); } catch { /* quadro indisponível */ }
    }, 180);
  }
  function onStage() {
    const live = el.video.classList.contains('on');
    el.room.classList.toggle('live', live);
    const want = live && ambPref;
    if (want !== ambOn) { ambOn = want; ambient(want); }
    if (!live) { el.room.classList.remove('idle'); clearTimeout(idleTimer); } else wake();
  }
  function toggleAmbient() {
    ambPref = !ambPref;
    localStorage.setItem('gshare:ambient', ambPref ? '1' : '0');
    ambOn = false;
    onStage();
  }

  // ------------------------------------------------------------ chat flutuante
  const feed = $('#chat-feed');
  function chatOverlay(m) {
    const d = document.createElement('div');
    d.className = 'feed-item';
    d.innerHTML = '<b translate="no" style="color:' + esc(m.color) + '">' + esc(m.name) + '</b><span translate="no"></span>';
    d.querySelector('span').textContent = m.text || m.file || '';
    feed.append(d);
    while (feed.children.length > 4) feed.firstElementChild.remove();
    setTimeout(() => { d.classList.add('out'); setTimeout(() => d.remove(), 450); }, 6500);
    sound('tick');
  }
  feed.addEventListener('click', () => app.setPanel(true, 'chat'));

  // ------------------------------------------------------------ cor de destaque
  let accent = 'lime';
  function applyAccent(a = accent) {
    accent = ACCENTS[a] ? a : 'lime';
    const root = document.documentElement;
    if (accent === 'lime') { root.style.removeProperty('--accent'); root.style.removeProperty('--accent-rgb'); return; }
    const light = root.dataset.theme === 'light';
    root.style.setProperty('--accent', ACCENTS[accent][light ? 1 : 0]);
    root.style.setProperty('--accent-rgb', ACCENTS[accent][2]);
  }
  new MutationObserver(() => applyAccent()).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  function accentRow() {
    if (!state.me.host) return '';
    return '<h6>' + t('Cor da sala') + '</h6><div class="colors accents">' + Object.entries(ACCENTS).map(([k, v]) =>
      '<button data-accent="' + k + '" class="' + (k === (state.settings.accent || 'lime') ? 'sel' : '') + '" style="background:' + v[0] + '" title="' + k + '"></button>').join('') + '</div>';
  }
  el.popover.addEventListener('click', (e) => {
    const b = e.target.closest('[data-accent]');
    if (!b || !state.me.host) return;
    app.wsSend({ t: 'settings', settings: { accent: b.dataset.accent } });
    el.popover.querySelectorAll('[data-accent]').forEach((x) => x.classList.toggle('sel', x === b));
  });

  // ------------------------------------------------------------ atalhos (?)
  function shortcuts() { $('#keys').showModal(); }
  $('#keys').addEventListener('click', (e) => { if (e.target.id === 'keys' || e.target.closest('[data-close]')) $('#keys').close(); });

  // ------------------------------------------------------------ tour do primeiro uso
  const TOUR = [
    ['[data-act="share"]', 'Compartilhe sua tela aqui', 'S'],
    ['[data-act="invite"]', 'Convide com código, link ou QR', 'I'],
    ['[data-act="pen"]', 'Aponte, rabisque e anote na tela', 'P · D'],
    ['[data-act="mic"]', 'Fale pelo microfone — ou segure Espaço', 'M'],
    ['[data-act="security"]', 'Decida quem entra e o que cada um pode fazer', 'K'],
    ['[data-act="more"]', 'Momentos, enquetes, replay, tema e idioma', '⋯'],
  ];
  let tourEl = null;
  function tour(step = 0) {
    tourEl?.remove();
    tourEl = null;
    const steps = TOUR.filter(([sel]) => document.querySelector(sel));
    if (step >= steps.length) { localStorage.setItem('gshare:tour', '1'); app.toast(t('Aperte ? a qualquer momento para ver os atalhos'), state.me.color); return; }
    const [sel, text, key] = steps[step];
    const target = document.querySelector(sel);
    const r = target.getBoundingClientRect();
    tourEl = document.createElement('div');
    tourEl.className = 'tour';
    tourEl.innerHTML = '<p class="eyebrow mono">' + (step + 1) + ' / ' + steps.length + '</p><b>' + esc(t(text)) + '</b>' +
      '<span class="tour-key"><kbd>' + esc(key) + '</kbd></span><div class="tour-actions"><button class="btn btn-ghost" data-skip>' + t('Pular') + '</button>' +
      '<button class="btn btn-primary" data-next>' + (step + 1 === steps.length ? t('Concluir') : t('Próximo')) + '</button></div>';
    document.body.append(tourEl);
    const tw = tourEl.offsetWidth, th = tourEl.offsetHeight;
    tourEl.style.left = Math.max(12, Math.min(innerWidth - tw - 12, r.left + r.width / 2 - tw / 2)) + 'px';
    tourEl.style.top = Math.max(12, r.top - th - 18) + 'px';
    tourEl.style.setProperty('--ax', (r.left + r.width / 2 - parseFloat(tourEl.style.left)) + 'px');
    target.classList.add('tour-hl');
    const done = () => target.classList.remove('tour-hl');
    tourEl.querySelector('[data-next]').addEventListener('click', () => { done(); tour(step + 1); });
    tourEl.querySelector('[data-skip]').addEventListener('click', () => { done(); tourEl.remove(); tourEl = null; localStorage.setItem('gshare:tour', '1'); });
  }
  function maybeTour() {
    if (localStorage.getItem('gshare:tour') || matchMedia('(pointer: coarse)').matches) return;
    setTimeout(() => { if (!el.room.hidden && !document.querySelector('dialog[open]')) tour(0); }, 900);
  }

  // ------------------------------------------------------------ transições
  function transition(fn) {
    if (!document.startViewTransition || reduced) { fn(); return; }
    document.startViewTransition(fn);
  }

  // ------------------------------------------------------------ painel: deslizar para fechar (celular)
  {
    const panel = $('#panel');
    const grip = panel.querySelector('.panel-tabs');
    let y0 = null, dy = 0;
    grip.addEventListener('touchstart', (e) => { if (innerWidth > 900) return; y0 = e.touches[0].clientY; dy = 0; panel.style.transition = 'none'; }, { passive: true });
    grip.addEventListener('touchmove', (e) => {
      if (y0 === null) return;
      dy = Math.max(0, e.touches[0].clientY - y0);
      panel.style.transform = `translateY(${dy}px)`;
    }, { passive: true });
    grip.addEventListener('touchend', () => {
      if (y0 === null) return;
      panel.style.transition = '';
      panel.style.transform = '';
      if (dy > 90) app.setPanel(false);
      y0 = null;
    });
  }

  // ------------------------------------------------------------ código em caixinhas
  function initOtp() {
    const box = $('#otp');
    const cells = [...box.querySelectorAll('input')];
    const hidden = $('#join-code');
    const sync = () => {
      const v = cells.map((c) => c.value).join('').toLowerCase();
      hidden.value = v.length === 6 ? v.slice(0, 3) + '-' + v.slice(3) : v;
      hidden.dispatchEvent(new Event('input'));
      box.classList.toggle('full', v.length === 6);
    };
    cells.forEach((c, i) => {
      c.addEventListener('input', () => {
        c.value = c.value.replace(/[^a-z0-9]/gi, '').slice(-1).toUpperCase();
        if (c.value && i < cells.length - 1) cells[i + 1].focus();
        sync();
      });
      c.addEventListener('keydown', (e) => {
        if (e.key === 'Backspace' && !c.value && i > 0) { e.preventDefault(); cells[i - 1].value = ''; cells[i - 1].focus(); sync(); }
        else if (e.key === 'ArrowLeft' && i > 0) cells[i - 1].focus();
        else if (e.key === 'ArrowRight' && i < cells.length - 1) cells[i + 1].focus();
        else if (e.key === 'Enter') { e.preventDefault(); $('#join-form').requestSubmit(); }
      });
      c.addEventListener('paste', (e) => {
        e.preventDefault();
        const code = app.normalizeCode(e.clipboardData.getData('text'));
        const flat = code.replace(/-/g, '');
        if (/^[a-z0-9]{3}-[a-z0-9]{3}$/.test(code)) {
          cells.forEach((x, j) => { x.value = flat[j].toUpperCase(); });
          cells[cells.length - 1].focus();
          sync();
        } else if (app.ROOM_RE.test(code)) {
          app.navigate('/r/' + code); // link ou código personalizado: entra direto
        }
      });
      c.addEventListener('focus', () => c.select());
    });
  }

  // ------------------------------------------------------------ demonstração animada da landing
  let demoTimer = 0;
  function startDemo() {
    const demo = $('#demo');
    if (!demo || reduced) return;
    const chat = demo.querySelector('.demo-chat');
    const react = demo.querySelector('.demo-react');
    const lines = [['Ana', '#3dd6ff', 'olha esse pico aqui 👀'], ['Leo', '#ff6b9d', 'faz sentido, e o Q3?'], ['Bia', '#ffb13d', 'marquei o momento 📌'], ['Ana', '#3dd6ff', 'perfeito, valeu!']];
    const emojis = ['🔥', '👏', '❤️', '🎉', '👀'];
    let i = 0;
    clearInterval(demoTimer);
    demoTimer = setInterval(() => {
      if (el.landing.hidden || document.hidden) return;
      const [n, c, txt] = lines[i++ % lines.length];
      const m = document.createElement('div');
      m.className = 'demo-msg';
      m.innerHTML = '<b style="color:' + c + '">' + n + '</b> <span translate="no"></span>';
      m.querySelector('span').textContent = txt;
      chat.append(m);
      while (chat.children.length > 3) chat.firstElementChild.remove();
      const r = document.createElement('span');
      r.className = 'demo-emoji';
      r.textContent = emojis[i % emojis.length];
      r.style.left = 15 + Math.random() * 70 + '%';
      react.append(r);
      setTimeout(() => r.remove(), 2400);
    }, 1700);
  }

  return {
    sound, toggleSound, get soundOn() { return soundOn; },
    onStage, toggleAmbient, get ambientOn() { return ambPref; },
    chatOverlay,
    applyAccent, accentRow,
    shortcuts, maybeTour, tour,
    transition,
    initOtp, startDemo,
    wake,
  };
}
