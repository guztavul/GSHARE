// Diferenciais: quadro branco colaborativo, marca d'água contra vazamento,
// copiar texto da tela (OCR local) e mini sala flutuante (Document PiP).
import { t } from './i18n.js';

const OCR_BASE = '/vendor/tesseract';

export function createExtras(app) {
  const { state, el, $, esc } = app;

  // ================================================================ quadro branco
  const B = { on: false, keepPrev: false };
  const board = $('#board');

  function boardVisible() { return B.on && !el.video.classList.contains('on'); }
  let wasVisible = false;
  function layoutBoard() {
    const vis = boardVisible();
    // Transmissão começou com o quadro aberto: tira os traços do quadro de cima da tela.
    // (Quando ela termina, o servidor reenvia o quadro.)
    if (wasVisible && !vis && B.on) app.overlay().clear();
    wasVisible = vis;
    if (!vis) { board.hidden = true; return; }
    const r = app.overlay().contentRect();
    Object.assign(board.style, { left: r.x + 'px', top: r.y + 'px', width: r.w + 'px', height: r.h + 'px' });
    board.hidden = false;
  }
  new ResizeObserver(layoutBoard).observe(el.stage);

  function loadBoard(items) {
    const ov = app.overlay();
    ov.clear();
    for (const it of items || []) {
      if (it.k === 'd') ov.remoteDraw({ id: it.id, pts: it.pts, color: it.color, keep: true });
      else ov.addShape(it);
    }
  }
  function setBoard(on, items) {
    const ov = app.overlay();
    const was = B.on;
    B.on = !!on;
    if (B.on && !was) { B.keepPrev = ov.getKeep(); ov.setKeep(true); }
    if (!B.on && was) { ov.setKeep(B.keepPrev); ov.clear(); }
    if (B.on && items) loadBoard(items);
    app.renderStage();
    layoutBoard();
    app.renderDock();
  }
  function toggleBoard() {
    if (!state.me.host && !app.canPresentNow()) { app.toast(t('Peça ao anfitrião para abrir o quadro'), 'var(--muted)'); return; }
    app.wsSend({ t: 'board', on: !B.on });
  }

  // ================================================================ marca d'água
  const wm = $('#watermark');
  const wmOn = () => !!state.settings.watermark && !state.localStream && !!state.presenter;
  function wmText() {
    const d = new Date();
    return `${state.me.name} · ${state.me.id || ''} · ${d.toLocaleDateString()} ${d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
  }
  const xml = (s) => String(s).replace(/[<>&'"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' }[c]));
  function renderWatermark() {
    const on = wmOn();
    wm.hidden = !on;
    if (!on) return;
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="420" height="220"><text x="10" y="120" transform="rotate(-24 210 110)" fill="white" font-family="Inter Tight, sans-serif" font-size="17" font-weight="600">${xml(wmText())}</text></svg>`;
    wm.style.backgroundImage = `url("data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}")`;
  }
  setInterval(() => { if (wmOn()) renderWatermark(); }, 60_000);
  /** Carimba a marca d'água em capturas/gravações de quem assiste. */
  function stamp(ctx, w, h) {
    if (!wmOn()) return;
    ctx.save();
    ctx.globalAlpha = 0.16;
    ctx.fillStyle = '#fff';
    ctx.font = `600 ${Math.max(14, Math.round(w / 70))}px Inter Tight, sans-serif`;
    ctx.translate(w / 2, h / 2);
    ctx.rotate(-0.42);
    const txt = wmText();
    const step = Math.max(160, w / 6);
    for (let y = -h; y < h; y += step * 0.55) for (let x = -w; x < w; x += step * 2.2) ctx.fillText(txt, x, y);
    ctx.restore();
  }

  // ================================================================ copiar texto da tela (OCR)
  let ocrWorker = null;
  let ocrBusy = false;
  async function getWorker(onProgress) {
    if (ocrWorker) return ocrWorker;
    const mod = await import(`${OCR_BASE}/tesseract.esm.min.js`);
    const createWorker = mod.createWorker || mod.default?.createWorker;
    ocrWorker = await createWorker(['por', 'eng'], 1, {
      workerPath: `${OCR_BASE}/worker.min.js`,
      corePath: `${OCR_BASE}/core`,
      langPath: `${OCR_BASE}/lang`,
      workerBlobURL: false,
      logger: (m) => { if (m.status && typeof m.progress === 'number') onProgress?.(m); },
    });
    return ocrWorker;
  }
  function startOcr() {
    if (!el.video.classList.contains('on')) { app.toast(t('Nada na tela para ler'), 'var(--muted)'); return; }
    app.setToolDirect('ocr');
    app.toast(t('Arraste sobre o texto que quer copiar'), state.me.color);
  }
  async function ocr(rect) {
    app.overlay().setTool('none');
    app.renderDock();
    const v = el.video;
    if (!v.videoWidth || ocrBusy) return;
    ocrBusy = true;
    const sx = rect.x * v.videoWidth, sy = rect.y * v.videoHeight;
    const sw = rect.w * v.videoWidth, sh = rect.h * v.videoHeight;
    const scale = sw < 900 ? Math.min(3, 900 / sw) : 1; // ampliar melhora a leitura
    const c = document.createElement('canvas');
    c.width = Math.round(sw * scale); c.height = Math.round(sh * scale);
    const cx = c.getContext('2d');
    cx.imageSmoothingQuality = 'high';
    cx.drawImage(v, sx, sy, sw, sh, 0, 0, c.width, c.height);
    const panel = showOcrPanel();
    try {
      const w = await getWorker((m) => panel.progress(m));
      panel.progress({ status: 'recognizing text', progress: 0 });
      const { data } = await w.recognize(c);
      const text = (data.text || '').replace(/\n{3,}/g, '\n\n').trim();
      panel.done(text);
      if (text) {
        try { await navigator.clipboard.writeText(text); app.toast(t('Texto copiado'), state.me.color); } catch { /* copia manual pelo painel */ }
      }
    } catch (err) {
      console.warn('ocr', err);
      panel.done('', true);
    } finally { ocrBusy = false; }
  }
  function showOcrPanel() {
    document.querySelector('.ocr-panel')?.remove();
    const p = document.createElement('div');
    p.className = 'ocr-panel';
    p.innerHTML = '<div class="ocr-head"><span class="eyebrow mono">' + t('// texto da tela') + '</span><button class="icon-btn" data-x>✕</button></div>' +
      '<div class="ocr-prog"><span></span></div><p class="muted small ocr-status">' + t('Carregando leitor de texto…') + '</p>' +
      '<textarea readonly hidden translate="no"></textarea><div class="ocr-actions" hidden><button class="btn btn-primary" data-copy-ocr>' + t('Copiar') + '</button></div>';
    el.stage.append(p);
    const ta = p.querySelector('textarea');
    p.querySelector('[data-x]').addEventListener('click', () => p.remove());
    p.querySelector('[data-copy-ocr]').addEventListener('click', () => app.copyText(ta.value, t('Texto copiado')));
    return {
      progress(m) {
        p.querySelector('.ocr-prog span').style.width = Math.round((m.progress || 0) * 100) + '%';
        p.querySelector('.ocr-status').textContent = m.status === 'recognizing text' ? t('Lendo o texto…') : t('Carregando leitor de texto…');
      },
      done(text, failed) {
        p.querySelector('.ocr-prog').hidden = true;
        const st = p.querySelector('.ocr-status');
        if (failed) { st.textContent = t('Não foi possível ler o texto'); return; }
        if (!text) { st.textContent = t('Nenhum texto encontrado nessa área'); return; }
        st.textContent = t('Lido no seu navegador — nada foi enviado.');
        ta.hidden = false;
        ta.value = text;
        p.querySelector('.ocr-actions').hidden = false;
      },
    };
  }

  // ================================================================ mini sala flutuante (Document PiP)
  let pip = null; // { win, els }
  const pipSupported = 'documentPictureInPicture' in window;
  async function openPip() {
    if (pip) { pip.win.close(); return; }
    if (!pipSupported) {
      if (el.video.classList.contains('on') && !wmOn()) app.togglePip();
      else app.toast(t('Mini sala flutuante exige Chrome ou Edge'), 'var(--muted)');
      return;
    }
    let win;
    try {
      win = await window.documentPictureInPicture.requestWindow({ width: 380, height: 560 });
    } catch {
      app.toast(t('O navegador bloqueou a janela flutuante — clique no botão de novo'), 'var(--muted)');
      return;
    }
    const doc = win.document;
    doc.documentElement.dataset.theme = document.documentElement.dataset.theme || 'dark';
    const acc = document.documentElement.style.getPropertyValue('--accent');
    if (acc) { doc.documentElement.style.setProperty('--accent', acc); doc.documentElement.style.setProperty('--accent-rgb', document.documentElement.style.getPropertyValue('--accent-rgb')); }
    const link = doc.createElement('link');
    link.rel = 'stylesheet';
    link.href = new URL('/styles.css', location.href).href;
    doc.head.append(link);
    doc.title = 'GSHARE';
    doc.body.className = 'pip-body';
    doc.body.innerHTML =
      '<div class="pip"><header class="pip-top"><span class="brand-dot"></span><b class="mono" translate="no"></b><span class="pip-count mono small"></span></header>' +
      '<div class="pip-video"><video autoplay playsinline muted></video><div class="pip-wm" hidden></div><div class="pip-react"></div><div class="pip-empty muted small">' + t('Ninguém está transmitindo') + '</div></div>' +
      '<ol class="pip-chat"></ol>' +
      '<div class="pip-emojis"></div>' +
      '<form class="pip-form"><input maxlength="600" placeholder="' + t('Mensagem…') + '" /><button class="btn btn-primary">' + t('Enviar') + '</button></form></div>';
    const q = (s) => doc.querySelector(s);
    q('.pip-top b').textContent = app.fmtCode(state.room);
    const emo = q('.pip-emojis');
    for (const e of app.EMOJIS) {
      const b = doc.createElement('button');
      b.textContent = e;
      b.addEventListener('click', () => app.react(e));
      emo.append(b);
    }
    q('.pip-form').addEventListener('submit', (e) => {
      e.preventDefault();
      const i = q('.pip-form input');
      const text = i.value.trim();
      if (text) app.wsSend({ t: 'chat', text });
      i.value = '';
    });
    pip = { win, q };
    win.addEventListener('pagehide', () => { pip = null; app.renderDock(); });
    syncPip();
    app.renderDock();
  }
  function syncPip() {
    if (!pip) return;
    const v = pip.q('.pip-video video');
    const src = el.video.srcObject;
    if (v.srcObject !== src) { v.srcObject = src; if (src) v.play().catch(() => {}); }
    pip.q('.pip-empty').hidden = !!src;
    pip.q('.pip-count').textContent = (state.peers.size + 1) + ' ' + t('na sala');
    const w = pip.q('.pip-wm');
    w.hidden = !wmOn();
    if (wmOn()) w.style.backgroundImage = wm.style.backgroundImage;
  }
  function pipChat(m) {
    if (!pip) return;
    const li = pip.win.document.createElement('li');
    const b = pip.win.document.createElement('b');
    b.style.color = m.color;
    b.textContent = m.name + ' ';
    li.append(b, m.text || m.file || '');
    const list = pip.q('.pip-chat');
    list.append(li);
    while (list.children.length > 30) list.firstElementChild.remove();
    list.scrollTop = list.scrollHeight;
  }
  function pipReact(emoji) {
    if (!pip) return;
    const s = pip.win.document.createElement('span');
    s.className = 'reaction';
    s.textContent = emoji;
    s.style.left = 10 + Math.random() * 80 + '%';
    pip.q('.pip-react').append(s);
    setTimeout(() => s.remove(), 2700);
  }

  return {
    // quadro
    boardVisible, layoutBoard, setBoard, toggleBoard, get boardOn() { return B.on; },
    // marca d'água
    renderWatermark, stamp, wmOn,
    // OCR
    startOcr, ocr,
    // PiP
    openPip, syncPip, pipChat, pipReact, get pipOpen() { return !!pip; }, pipSupported,
    onLeave() {
      if (pip) pip.win.close();
      document.querySelector('.ocr-panel')?.remove();
      B.on = false;
      board.hidden = true;
      wm.hidden = true;
    },
  };
}
