// Cartão de citação para redes sociais (estilo "letras" do Spotify): cor da capa, texto grande,
// capa + título + autor no topo. Desenhado em <canvas> e exportado como PNG.

import { t } from './i18n.js';
import { safeName } from './highlights.js';
import { patternList, photoBackground, grain } from './backgrounds.js';

const FORMATS = {
  post: { w: 1080, h: 1350, label: 'formatPost' },
  story: { w: 1080, h: 1920, label: 'formatStory' },
  square: { w: 1080, h: 1080, label: 'formatSquare' },
};

const PRESETS = [
  { id: 'indigo', c1: '#5b54e8', c2: '#2e2a85' },
  { id: 'terracotta', c1: '#c75a2a', c2: '#6e2611' },
  { id: 'forest', c1: '#2f7d4f', c2: '#123a25' },
  { id: 'rose', c1: '#d9467f', c2: '#7a1d45' },
  { id: 'night', c1: '#2a3140', c2: '#0b0e14' },
];

// Degradês prontos (ângulo no padrão do CSS: 0 = para cima, 90 = para a direita)
const GRADIENTS = [
  { id: 'g-sunset', stops: ['#ff5f6d', '#ffc371'], angle: 135 },
  { id: 'g-fire', stops: ['#f12711', '#f5af19'], angle: 150 },
  { id: 'g-cosmic', stops: ['#ff00cc', '#333399'], angle: 135 },
  { id: 'g-purple', stops: ['#7f00ff', '#e100ff'], angle: 135 },
  { id: 'g-lavender', stops: ['#c471f5', '#fa71cd'], angle: 135 },
  { id: 'g-ocean', stops: ['#2e3192', '#1bffff'], angle: 160 },
  { id: 'g-mint', stops: ['#11998e', '#38ef7d'], angle: 135 },
  { id: 'g-midnight', stops: ['#0f2027', '#203a43', '#2c5364'], angle: 160 },
  { id: 'g-peach', stops: ['#ffecd2', '#fcb69f'], angle: 135 },
  { id: 'g-sky', stops: ['#a1c4fd', '#c2e9fb'], angle: 160 },
];
const DEFAULT_CUSTOM = { c1: '#6366f1', c2: '#ec4899', gradient: true, angle: 135 };

const bgCache = new Map(); // estampas já desenhadas (são caras de gerar)
let photo = null;          // imagem escolhida pelo usuário (só nesta sessão)

const STYLES = {
  bold: { label: 'styleBold', font: (s) => `700 ${s}px "Atkinson Hyperlegible", "Segoe UI", system-ui, sans-serif`, lh: 1.22 },
  book: { label: 'styleBook', font: (s) => `italic 400 ${s}px "Literata", Georgia, serif`, lh: 1.36 },
};

let ctx = null;
const st = { format: 'post', color: 'cover', style: 'bold', panel: true, custom: { ...DEFAULT_CUSTOM } };
let saveTimer = null;

/** Guarda as escolhas do cartão nas preferências (formato, cor, estilo, painel, cor personalizada). */
function saveChoices() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => ctx.setSetting('shareCard', {
    format: st.format, color: st.color === 'photo' ? 'cover' : st.color, style: st.style, panel: st.panel, custom: st.custom,
  }), 300);
}
let data = null; // { text, title, author, chapterLabel, cover: ImageBitmap|null, coverColor }

export function initShareCard(context) {
  ctx = context;
}

export function shareOpen() {
  return !document.querySelector('#share-modal').hidden;
}

export async function openShareCard({ text, title, author, chapterLabel, coverBlob }) {
  let cover = null;
  let coverColor = null;
  if (coverBlob) {
    try {
      cover = await createImageBitmap(coverBlob);
      coverColor = dominantColor(cover);
    } catch { cover = null; }
  }
  data = { text: cleanQuote(text), title, author, chapterLabel, cover, coverColor };
  const saved = ctx.settings().shareCard;
  if (saved && !data.restored) {
    Object.assign(st, saved, { custom: { ...DEFAULT_CUSTOM, ...(saved.custom || {}) } });
    if (!FORMATS[st.format]) st.format = 'post';
    if (!STYLES[st.style]) st.style = 'bold';
  }
  if (st.color === 'photo' && !photo) st.color = 'cover';
  if (st.color === 'cover' && !coverColor) st.color = 'indigo';
  await Promise.all([
    document.fonts.load('700 60px "Atkinson Hyperlegible"'),
    document.fonts.load('italic 400 60px "Literata"'),
    document.fonts.load('700 40px "Atkinson Hyperlegible"'),
  ]).catch(() => {});
  buildModal();
}

export function closeShareCard() {
  const m = document.querySelector('#share-modal');
  m.hidden = true;
  m.textContent = '';
  data = null;
}

function cleanQuote(s) {
  return s.replace(/\s*\n\s*/g, ' ').replace(/\s{2,}/g, ' ').trim();
}

// ----- Interface -----

function buildModal() {
  const m = document.querySelector('#share-modal');
  m.textContent = '';
  m.hidden = false;

  const box = el('div', 'share-box');
  const preview = el('div', 'share-preview');
  const canvas = document.createElement('canvas');
  preview.append(canvas);

  const side = el('div', 'share-side');
  const h2 = el('h2');
  h2.append(t('shareTitle'));
  const close = el('button', 'icon-btn');
  close.innerHTML = '<svg viewBox="0 0 24 24"><path d="M6.4 5 5 6.4 10.6 12 5 17.6 6.4 19l5.6-5.6 5.6 5.6 1.4-1.4-5.6-5.6L19 6.4 17.6 5 12 10.6z"/></svg>';
  close.setAttribute('aria-label', t('close'));
  close.addEventListener('click', closeShareCard);
  h2.append(close);
  side.append(h2);

  // Formato
  side.append(group(t('format'), choice(Object.entries(FORMATS).map(([k, f]) => [k, t(f.label)]), 'format')));
  // Estilo do texto
  side.append(group(t('style'), choice(Object.entries(STYLES).map(([k, s]) => [k, t(s.label)]), 'style')));
  const tg = el('label', 'toggle');
  const cb = Object.assign(document.createElement('input'), { type: 'checkbox', checked: st.panel });
  cb.addEventListener('change', () => { st.panel = cb.checked; draw(); });
  const tl = el('span');
  tl.textContent = t('textPanel');
  tg.append(cb, ' ', tl);
  side.append(tg);
  let editor = null;
  const selectSwatch = (b, id) => {
    st.color = id;
    m.querySelectorAll('.share-swatch').forEach((x) => x.classList.toggle('active', x === b));
    if (editor) editor.hidden = id !== 'custom';
    draw();
  };

  // Cores
  const sw = el('div', 'share-swatches');
  const options = [];
  if (data.coverColor) options.push({ id: 'cover', ...coverPalette(data.coverColor) });
  options.push(...PRESETS);
  for (const p of options) {
    const b = el('button', 'share-swatch' + (p.id === 'cover' ? ' cover' : ''));
    b.style.setProperty('--c', `linear-gradient(135deg, ${p.c1}, ${p.c2})`);
    b.style.background = `linear-gradient(135deg, ${p.c1}, ${p.c2})`;
    b.title = p.id === 'cover' ? t('fromCover') : '';
    if (p.id === 'cover') b.textContent = 'Aa';
    b.classList.toggle('active', st.color === p.id);
    b.addEventListener('click', () => selectSwatch(b, p.id));
    sw.append(b);
  }
  side.append(group(t('colors'), sw));

  // Degradês prontos + personalizado
  const gw = el('div', 'share-swatches');
  for (const p of GRADIENTS) {
    const b = el('button', 'share-swatch');
    b.style.background = cssGradient(p.stops, p.angle);
    b.setAttribute('aria-label', t('gradients'));
    b.classList.toggle('active', st.color === p.id);
    b.addEventListener('click', () => selectSwatch(b, p.id));
    gw.append(b);
  }
  const cust = el('button', 'share-swatch custom');
  cust.title = t('customColor');
  cust.setAttribute('aria-label', t('customColor'));
  cust.innerHTML = '<svg viewBox="0 0 24 24"><path d="M12 3a9 9 0 0 0 0 18c.8 0 1.5-.7 1.5-1.5 0-.4-.1-.7-.4-1-.2-.3-.4-.6-.4-1 0-.8.7-1.5 1.5-1.5H16a5 5 0 0 0 5-5c0-4.4-4-8-9-8zm-5.5 9a1.5 1.5 0 1 1 0-3 1.5 1.5 0 0 1 0 3zm3-4a1.5 1.5 0 1 1 0-3 1.5 1.5 0 0 1 0 3zm5 0a1.5 1.5 0 1 1 0-3 1.5 1.5 0 0 1 0 3zm3 4a1.5 1.5 0 1 1 0-3 1.5 1.5 0 0 1 0 3z"/></svg>';
  cust.classList.toggle('active', st.color === 'custom');
  cust.addEventListener('click', () => selectSwatch(cust, 'custom'));
  gw.append(cust);
  side.append(group(t('gradients'), gw));
  editor = buildEditor(() => { draw(); });
  editor.hidden = st.color !== 'custom';
  side.append(editor);

  const pw = el('div', 'share-swatches');
  for (const p of patterns()) {
    // (estampas)
    const b = el('button', 'share-swatch pattern');
    b.style.background = `center / cover url(${thumb(p)})`;
    b.title = t(p.label);
    b.setAttribute('aria-label', t(p.label));
    b.classList.toggle('active', st.color === p.id);
    b.addEventListener('click', () => selectSwatch(b, p.id));
    pw.append(b);
  }
  const file = Object.assign(document.createElement('input'), { type: 'file', accept: 'image/*', hidden: true });
  const up = el('button', 'share-swatch upload');
  up.title = t('yourImage');
  up.setAttribute('aria-label', t('yourImage'));
  const setUpThumb = () => {
    up.innerHTML = photo ? '' : '<svg viewBox="0 0 24 24"><path d="M19 13h-6v6h-2v-6H5v-2h6V5h2v6h6z"/></svg>';
    if (photo) up.style.background = `center / cover url(${photo.thumb})`;
  };
  setUpThumb();
  up.classList.toggle('active', st.color === 'photo' && !!photo);
  up.addEventListener('click', () => file.click());
  file.addEventListener('change', async () => {
    const f = file.files[0];
    file.value = '';
    if (!f) return;
    try {
      const bmp = await createImageBitmap(f);
      const c = document.createElement('canvas');
      c.width = c.height = 72;
      const s2 = Math.max(72 / bmp.width, 72 / bmp.height);
      c.getContext('2d').drawImage(bmp, (72 - bmp.width * s2) / 2, (72 - bmp.height * s2) / 2, bmp.width * s2, bmp.height * s2);
      photo = { bitmap: bmp, thumb: c.toDataURL() };
      bgCache.clear();
      setUpThumb();
      selectSwatch(up, 'photo');
    } catch { ctx.toast(t('copyFailed')); }
  });
  pw.append(up, file);
  side.append(group(t('patterns'), pw));

  // Ações
  const actions = el('div', 'share-actions');
  const dl = el('button', 'btn primary');
  dl.innerHTML = '<svg viewBox="0 0 24 24"><path d="M5 20h14v-2H5zM19 9h-4V3H9v6H5l7 7z"/></svg>';
  dl.append(t('downloadImage'));
  dl.addEventListener('click', download);
  const cp = el('button', 'btn');
  cp.innerHTML = '<svg viewBox="0 0 24 24"><path d="M16 1H4a2 2 0 0 0-2 2v14h2V3h12zm3 4H8a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2zm0 16H8V7h11z"/></svg>';
  cp.append(t('copyImage'));
  cp.addEventListener('click', copyImage);
  actions.append(dl, cp);
  if (navigator.canShare) {
    const probe = new File([new Blob(['x'], { type: 'image/png' })], 'x.png', { type: 'image/png' });
    if (navigator.canShare({ files: [probe] })) {
      const sh = el('button', 'btn');
      sh.innerHTML = '<svg viewBox="0 0 24 24"><path d="M18 16a3 3 0 0 0-2 .8L8.9 12.7a3.2 3.2 0 0 0 0-1.4L16 7.2A3 3 0 1 0 15 5l.1.7L8 9.8a3 3 0 1 0 0 4.4l7.1 4.2-.1.6a3 3 0 1 0 3-3z"/></svg>';
      sh.append(t('shareImage'));
      sh.addEventListener('click', shareImage);
      actions.append(sh);
    }
  }
  side.append(actions);

  box.append(preview, side);
  m.append(box);
  m.onclick = (e) => { if (e.target === m) closeShareCard(); };
  m.onkeydown = (e) => { e.stopPropagation(); if (e.key === 'Escape') closeShareCard(); };
  draw();
  dl.focus();

  function choice(items, key) {
    const c = el('div', 'choice');
    for (const [v, label] of items) {
      const b = el('button');
      b.textContent = label;
      b.classList.toggle('active', st[key] === v);
      b.addEventListener('click', () => {
        st[key] = v;
        c.querySelectorAll('button').forEach((x) => x.classList.toggle('active', x === b));
        draw();
      });
      c.append(b);
    }
    return c;
  }
}

function buildEditor(onChange) {
  const c = st.custom;
  const box = el('div', 'grad-editor');
  const bar = el('div', 'grad-bar');
  const row = el('div', 'grad-row');
  const pick = (key, label) => {
    const wrap = el('label', 'color-pick');
    wrap.title = label;
    const inp = Object.assign(document.createElement('input'), { type: 'color', value: c[key] });
    inp.setAttribute('aria-label', label);
    inp.addEventListener('input', () => { c[key] = inp.value; sync(); onChange(); });
    const txt = el('span');
    txt.textContent = label;
    wrap.append(inp, txt);
    return { wrap, inp };
  };
  const p1 = pick('c1', t('color1'));
  const p2 = pick('c2', t('color2'));
  const swap = el('button', 'icon-btn swap');
  swap.title = t('swapColors');
  swap.setAttribute('aria-label', t('swapColors'));
  swap.innerHTML = '<svg viewBox="0 0 24 24"><path d="M6.99 11 3 15l3.99 4v-3H14v-2H6.99zM21 9l-3.99-4v3H10v2h7.01v3z"/></svg>';
  swap.addEventListener('click', () => {
    [c.c1, c.c2] = [c.c2, c.c1];
    p1.inp.value = c.c1;
    p2.inp.value = c.c2;
    sync();
    onChange();
  });
  row.append(p1.wrap, swap, p2.wrap);

  const tg = el('label', 'toggle');
  const cb = Object.assign(document.createElement('input'), { type: 'checkbox', checked: c.gradient });
  cb.addEventListener('change', () => { c.gradient = cb.checked; sync(); onChange(); });
  const tl = el('span');
  tl.textContent = t('gradientToggle');
  tg.append(cb, ' ', tl);

  const ang = el('div', 'grad-angle');
  const al = el('span');
  al.textContent = t('angle');
  const range = Object.assign(document.createElement('input'), { type: 'range', min: 0, max: 360, step: 5, value: c.angle });
  range.setAttribute('aria-label', t('angle'));
  const av = el('span', 'grad-angle-val');
  range.addEventListener('input', () => { c.angle = Number(range.value); sync(); onChange(); });
  ang.append(al, range, av);

  box.append(bar, row, tg, ang);
  function sync() {
    bar.style.background = c.gradient ? cssGradient([c.c1, c.c2], 90) : c.c1;
    p2.wrap.hidden = !c.gradient;
    swap.hidden = !c.gradient;
    ang.hidden = !c.gradient;
    av.textContent = `${c.angle}°`;
    const cs = document.querySelector('#share-modal .share-swatch.custom');
    if (cs) cs.style.background = c.gradient ? cssGradient([c.c1, c.c2], c.angle) : c.c1;
  }
  queueMicrotask(sync);
  return box;
}

function cssGradient(stops, angle) {
  return `linear-gradient(${angle}deg, ${stops.join(', ')})`;
}

/** Cor do texto conforme a claridade média das cores do fundo. */
function textColorFor(stops) {
  const lum = stops.map((h) => {
    const n = parseInt(h.slice(1), 16);
    return 0.2126 * ((n >> 16) & 255) + 0.7152 * ((n >> 8) & 255) + 0.0722 * (n & 255);
  });
  const avg = lum.reduce((a, b) => a + b, 0) / lum.length;
  return avg > 168 ? '#22252b' : '#ffffff';
}

function group(label, content) {
  const g = el('div');
  const l = el('div', 'setting-label');
  l.textContent = label;
  g.append(l, content);
  return g;
}

function el(tag, cls) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  return e;
}

function canvasEl() {
  return document.querySelector('#share-modal canvas');
}

// ----- Desenho -----

function patterns() {
  return patternList(data.coverColor ? data.coverColor.h : null);
}

function palette() {
  if (st.color === 'cover' && data.coverColor) return coverPalette(data.coverColor);
  if (st.color === 'photo' && photo) return { id: 'photo', fg: '#ffffff', shadow: true, draw: photoBackground(photo.bitmap) };
  if (st.color === 'custom') {
    const c = st.custom;
    const stops = c.gradient ? [c.c1, c.c2] : [c.c1, c.c1];
    return { id: 'custom', stops, angle: c.angle, fg: textColorFor(c.gradient ? stops : [c.c1]) };
  }
  const gp = GRADIENTS.find((p) => p.id === st.color);
  if (gp) return { ...gp, fg: textColorFor(gp.stops) };
  return patterns().find((p) => p.id === st.color) || PRESETS.find((p) => p.id === st.color) || PRESETS[0];
}

function thumb(p) {
  const key = `thumb|${p.id}|${data.coverColor ? data.coverColor.h.toFixed(2) : ''}`;
  if (!bgCache.has(key)) {
    const c = document.createElement('canvas');
    c.width = c.height = 72;
    // Desenha numa escala maior e reduz, para a miniatura parecer com o cartão
    const big = new OffscreenCanvas(270, 270);
    p.draw(big.getContext('2d'), 270, 270);
    c.getContext('2d').drawImage(big, 0, 0, 72, 72);
    bgCache.set(key, c.toDataURL());
  }
  return bgCache.get(key);
}

function background(g, pal, W, H) {
  if (pal.draw) {
    const key = `${pal.id}|${W}x${H}|${data.coverColor ? data.coverColor.h.toFixed(2) : ''}`;
    let c = bgCache.get(key);
    if (!c) {
      c = new OffscreenCanvas(W, H);
      pal.draw(c.getContext('2d'), W, H);
      bgCache.set(key, c);
    }
    g.drawImage(c, 0, 0);
    return;
  }
  if (pal.stops) {
    // Mesmo comportamento do linear-gradient do CSS
    const a = (pal.angle * Math.PI) / 180;
    const dx = Math.sin(a);
    const dy = -Math.cos(a);
    const half = Math.abs(W / 2 * dx) + Math.abs(H / 2 * dy);
    const lg = g.createLinearGradient(W / 2 - dx * half, H / 2 - dy * half, W / 2 + dx * half, H / 2 + dy * half);
    pal.stops.forEach((c, i) => lg.addColorStop(i / (pal.stops.length - 1), c));
    g.fillStyle = lg;
    g.fillRect(0, 0, W, H);
    grain(g, W, H, 0.05);
    return;
  }
  const grad = g.createLinearGradient(0, 0, W * 0.6, H);
  grad.addColorStop(0, pal.c1);
  grad.addColorStop(1, pal.c2);
  g.fillStyle = grad;
  g.fillRect(0, 0, W, H);
  // Brilho suave no canto
  const glow = g.createRadialGradient(W * 0.85, H * 0.05, 0, W * 0.85, H * 0.05, W * 0.9);
  glow.addColorStop(0, 'rgba(255,255,255,.16)');
  glow.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = glow;
  g.fillRect(0, 0, W, H);
  grain(g, W, H, 0.05);
}

function draw() {
  const canvas = canvasEl();
  if (!canvas || !data) return;
  const { w: W, h: H } = FORMATS[st.format];
  canvas.width = W;
  canvas.height = H;
  const g = canvas.getContext('2d');
  const pal = palette();
  const fg = pal.fg || '#ffffff';
  const lightText = isLight(fg);
  const panel = st.panel;
  saveChoices();

  background(g, pal, W, H);

  const pad = 96;
  const inset = 40; // espaço interno dos painéis
  const top0 = pad + (st.format === 'story' ? 120 : 0);
  const footY = H - pad - (st.format === 'story' ? 120 : 0);

  // ---- Medidas: cabeçalho ----
  const coverH = 150;
  const cw = data.cover ? Math.round(coverH * Math.min(1, data.cover.width / data.cover.height)) : 0;
  const textX = data.cover ? pad + cw + 34 : pad;
  const maxTitleW = W - textX - pad;
  g.font = '700 44px "Atkinson Hyperlegible", "Segoe UI", sans-serif';
  const allTitle = wrap(g, data.title, maxTitleW);
  const titleLines = allTitle.slice(0, 2);
  if (allTitle.length > 2) titleLines[1] = ellipsize(g, titleLines[1] + '…', maxTitleW);
  const blockH = titleLines.length * 52 + (data.author ? 46 : 0);
  const headH = data.cover ? coverH : blockH;
  const quoteTop = top0 + headH + (panel ? 110 : 80);

  // ---- Medidas: citação (maior tamanho que couber) ----
  const style = STYLES[st.style];
  const areaBottom = footY - (panel ? 120 : 90);
  const areaH = areaBottom - quoteTop - (panel ? inset * 2 : 0);
  const maxW = W - pad * 2;
  const quote = st.style === 'book' ? `“${data.text}”` : data.text;
  let size = 88;
  let lines;
  for (; size >= 34; size -= 2) {
    g.font = style.font(size);
    lines = wrap(g, quote, maxW);
    if (lines.length * size * style.lh <= areaH) break;
  }
  if (size < 34) {
    size = 34;
    g.font = style.font(size);
    lines = wrap(g, quote, maxW);
    const max = Math.max(1, Math.floor(areaH / (size * style.lh)));
    if (lines.length > max) {
      lines = lines.slice(0, max);
      lines[max - 1] = ellipsize(g, lines[max - 1] + '…', maxW);
    }
  }
  const lh = size * style.lh;
  const textH = (lines.length - 1) * lh + size * 1.12;
  const freeH = areaBottom - quoteTop - textH - (panel ? inset * 2 : 0);
  const blockTop = quoteTop + Math.max(0, freeH * 0.42);       // topo do painel da citação
  const firstBase = blockTop + (panel ? inset : 0) + size * 0.92;

  // ---- Painéis de vidro fosco ----
  if (panel) {
    const snap = new OffscreenCanvas(W, H);
    snap.getContext('2d').drawImage(canvas, 0, 0);
    const px = pad - inset;
    const pw = W - (pad - inset) * 2;
    glass(g, snap, px, top0 - 34, pw, headH + 68, lightText, W);
    glass(g, snap, px, blockTop, pw, textH + inset * 2, lightText, W);
  } else if (pal.shadow) {
    g.shadowColor = pal.shadowColor || 'rgba(0,0,0,.45)';
    g.shadowBlur = 24;
    g.shadowOffsetY = 2;
  }

  // ---- Cabeçalho ----
  if (data.cover) {
    g.save();
    g.shadowColor = 'rgba(0,0,0,.35)';
    g.shadowBlur = 30;
    g.shadowOffsetY = 10;
    roundRect(g, pad, top0, cw, coverH, 14);
    g.fillStyle = '#000';
    g.fill();
    g.restore();
    g.save();
    roundRect(g, pad, top0, cw, coverH, 14);
    g.clip();
    g.drawImage(data.cover, pad, top0, cw, coverH);
    g.restore();
  }
  g.fillStyle = fg;
  g.textBaseline = 'alphabetic';
  g.font = '700 44px "Atkinson Hyperlegible", "Segoe UI", sans-serif';
  let ty = top0 + (data.cover ? (coverH - blockH) / 2 : 0) + 42;
  for (const line of titleLines) { g.fillText(line, textX, ty); ty += 52; }
  if (data.author) {
    g.globalAlpha = 0.78;
    g.font = '400 34px "Atkinson Hyperlegible", "Segoe UI", sans-serif';
    g.fillText(ellipsize(g, data.author, maxTitleW), textX, ty + 2);
    g.globalAlpha = 1;
  }

  // ---- Rodapé (só texto; sombra suave em fundos com textura) ----
  g.save();
  if (pal.shadow) {
    g.shadowColor = pal.shadowColor || 'rgba(0,0,0,.5)';
    g.shadowBlur = 16;
    g.shadowOffsetY = 1;
  }
  g.font = '400 28px "Atkinson Hyperlegible", "Segoe UI", sans-serif';
  g.globalAlpha = 0.78;
  const appName = 'libelia.app';
  const appW = g.measureText(appName).width;
  g.fillText(ellipsize(g, data.chapterLabel || '', W - pad * 2 - appW - 60), pad, footY);
  g.globalAlpha = 0.9;
  g.font = '700 28px "Atkinson Hyperlegible", "Segoe UI", sans-serif';
  g.textAlign = 'right';
  g.fillText(appName, W - pad, footY);
  g.restore();

  // ---- Citação ----
  g.font = style.font(size);
  g.fillStyle = fg;
  let qy = firstBase;
  for (const line of lines) {
    g.fillText(line, pad, qy);
    qy += lh;
  }
}

/** Painel translúcido: fundo desfocado + camada clara ou escura + borda sutil. */
function glass(g, snap, x, y, w, h, lightText, W, r = 30) {
  g.save();
  g.shadowColor = 'rgba(0,0,0,.18)';
  g.shadowBlur = 40;
  g.shadowOffsetY = 8;
  roundRect(g, x, y, w, h, r);
  g.fillStyle = lightText ? 'rgba(0,0,0,.01)' : 'rgba(255,255,255,.01)';
  g.fill();
  g.restore();

  g.save();
  roundRect(g, x, y, w, h, r);
  g.clip();
  g.filter = `blur(${Math.round(W / 36)}px)`;
  g.drawImage(snap, 0, 0);
  g.filter = 'none';
  g.fillStyle = lightText ? 'rgba(12,14,20,.42)' : 'rgba(255,255,255,.58)';
  g.fillRect(x, y, w, h);
  g.restore();

  g.save();
  roundRect(g, x + 0.75, y + 0.75, w - 1.5, h - 1.5, r);
  g.lineWidth = 1.5;
  g.strokeStyle = lightText ? 'rgba(255,255,255,.14)' : 'rgba(255,255,255,.7)';
  g.stroke();
  g.restore();
}

function isLight(color) {
  const c = color.startsWith('#') ? color : '#ffffff';
  const n = parseInt(c.slice(1), 16);
  const lum = 0.2126 * ((n >> 16) & 255) + 0.7152 * ((n >> 8) & 255) + 0.0722 * (n & 255);
  return lum > 140;
}

function wrap(g, text, maxW) {
  const words = text.split(/\s+/).filter(Boolean);
  const lines = [];
  let line = '';
  for (const w of words) {
    const test = line ? line + ' ' + w : w;
    if (g.measureText(test).width <= maxW || !line) {
      if (!line && g.measureText(w).width > maxW) { lines.push(...breakWord(g, w, maxW)); continue; }
      line = test;
    } else {
      lines.push(line);
      line = g.measureText(w).width > maxW ? '' : w;
      if (!line) lines.push(...breakWord(g, w, maxW));
    }
  }
  if (line) lines.push(line);
  return lines;
}

function breakWord(g, w, maxW) {
  const out = [];
  let cur = '';
  for (const ch of w) {
    if (g.measureText(cur + ch).width > maxW && cur) { out.push(cur); cur = ch; } else cur += ch;
  }
  if (cur) out.push(cur);
  return out;
}

function ellipsize(g, s, maxW) {
  if (g.measureText(s).width <= maxW) return s;
  let lo = 0;
  let hi = s.length;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (g.measureText(s.slice(0, mid).trimEnd() + '…').width <= maxW) lo = mid; else hi = mid - 1;
  }
  return s.slice(0, lo).trimEnd() + '…';
}

function roundRect(g, x, y, w, h, r) {
  g.beginPath();
  g.moveTo(x + r, y);
  g.arcTo(x + w, y, x + w, y + h, r);
  g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r);
  g.arcTo(x, y, x + w, y, r);
  g.closePath();
}

// ----- Cor da capa -----

function dominantColor(img) {
  const c = new OffscreenCanvas(48, 48);
  const g = c.getContext('2d', { willReadFrequently: true });
  g.drawImage(img, 0, 0, 48, 48);
  const px = g.getImageData(0, 0, 48, 48).data;
  const buckets = new Map();
  for (let i = 0; i < px.length; i += 4) {
    if (px[i + 3] < 200) continue;
    const [h, s, l] = rgbToHsl(px[i], px[i + 1], px[i + 2]);
    if (l < 0.08 || l > 0.92) continue;
    const key = Math.round(h * 24) % 24;
    const weight = 0.2 + s * s * 3; // prefere cores saturadas
    const b = buckets.get(key) || { w: 0, h: 0, s: 0, l: 0 };
    b.w += weight; b.h += h * weight; b.s += s * weight; b.l += l * weight;
    buckets.set(key, b);
  }
  let best = null;
  for (const b of buckets.values()) if (!best || b.w > best.w) best = b;
  if (!best) return null;
  return { h: best.h / best.w, s: best.s / best.w, l: best.l / best.w };
}

function coverPalette({ h, s }) {
  const sat = Math.max(0.25, Math.min(0.7, s));
  return { id: 'cover', c1: hsl(h, sat, 0.4), c2: hsl(h, sat * 0.9, 0.18) };
}

function rgbToHsl(r, g, b) {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h;
  if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
  else if (max === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  return [h / 6, s, l];
}

function hsl(h, s, l) {
  return `hsl(${Math.round(h * 360)} ${Math.round(s * 100)}% ${Math.round(l * 100)}%)`;
}

// ----- Exportar -----

function toBlob() {
  return new Promise((r) => canvasEl().toBlob(r, 'image/png'));
}

function fileName() {
  return `${safeName(data.title)} - ${t('share').toLowerCase()}.png`;
}

async function download() {
  const blob = await toBlob();
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = fileName();
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  ctx.toast(t('imageSaved'));
}

async function copyImage() {
  try {
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': toBlob() })]);
    ctx.toast(t('imageCopied'));
  } catch (err) {
    console.warn(err);
    ctx.toast(t('copyFailed'));
  }
}

async function shareImage() {
  try {
    const file = new File([await toBlob()], fileName(), { type: 'image/png' });
    await navigator.share({ files: [file], text: `${data.title}${data.author ? ' — ' + data.author : ''}` });
  } catch (err) {
    if (err.name !== 'AbortError') ctx.toast(t('copyFailed'));
  }
}
