import { Book, bookId, resolvePath, isExternal } from './epub.js';
import { library, prefs } from './storage.js';
import { t, setLanguage, getLanguage, translatePage, locale, LANGUAGES } from './i18n.js';
import {
  initHighlights, setBookHighlights, applyHighlights, attachHighlightFrame, hitHighlight, openHighlight,
  hideHlToolbar, hlToolbarOpen, highlightCss, renderHighlightList,
} from './highlights.js';
import { initShareCard, openShareCard, shareOpen, closeShareCard } from './sharecard.js';
import { initTts, ttsToggle, ttsStartFrom, ttsStop, ttsOnChapter, ttsCss, ttsActive, syncBar as syncTtsBar } from './tts.js';

// ===== Configuração =====

const THEMES = {
  light: { label: 'themeLight', bg: '#ffffff', fg: '#1f2328', link: '#3b5bdb', selection: 'rgba(79,70,229,.25)', img: 'none' },
  sepia: { label: 'themeSepia', bg: '#f4ecd8', fg: '#5b4636', link: '#9a4a1c', selection: 'rgba(160,82,45,.25)', img: 'none' },
  gray: { label: 'themeGray', bg: '#4a4c50', fg: '#e8e8e8', link: '#b3c3ff', selection: 'rgba(159,180,255,.3)', img: 'brightness(.9)' },
  dark: { label: 'themeDark', bg: '#1e1f22', fg: '#d6d6d6', link: '#8ea2ff', selection: 'rgba(142,162,255,.3)', img: 'brightness(.85)' },
  black: { label: 'themeBlack', bg: '#000000', fg: '#bdbdbd', link: '#8ea2ff', selection: 'rgba(142,162,255,.3)', img: 'brightness(.8)' },
};

const FONTS = {
  serif: 'Georgia, "Iowan Old Style", "Palatino Linotype", "Times New Roman", serif',
  sans: 'system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif',
  literata: '"Literata", Georgia, serif',
  lora: '"Lora", Georgia, serif',
  atkinson: '"Atkinson Hyperlegible", system-ui, sans-serif',
  dyslexic: '"OpenDyslexic", system-ui, sans-serif',
};

// Fontes embutidas (pasta fonts/): declaradas também dentro do iframe do capítulo
const EMBEDDED_FONTS = [
  ['Literata', 'literata'], ['Lora', 'lora'],
  ['Atkinson Hyperlegible', 'atkinson-hyperlegible'], ['OpenDyslexic', 'opendyslexic'],
];
const fontFaceCss = EMBEDDED_FONTS.map(([family, file]) =>
  [['400', 'normal'], ['400', 'italic'], ['700', 'normal']].map(([w, st]) =>
    `@font-face { font-family: "${family}"; src: url("${new URL(`../fonts/${file}-${w}-${st}.woff2`, import.meta.url)}") format("woff2"); font-weight: ${w}; font-style: ${st}; font-display: swap; }`,
  ).join('\n')).join('\n');
const DARK_THEMES = new Set(['gray', 'dark', 'black']);

const MARGINS = { narrow: { gap: 40, padV: 24 }, normal: { gap: 80, padV: 40 }, wide: { gap: 140, padV: 56 } };

const DEFAULTS = {
  theme: 'light', layout: 'single', fontSize: 100, font: 'original',
  lineHeight: 'original', margin: 'normal', justify: false,
  lang: null, // null = idioma do navegador
  ttsRate: 1, ttsVoice: null,
};

const SINGLE_MAX_W = 780;
const DOUBLE_MAX_W = 1500;
const SCROLL_MAX_W = 820;
const DOUBLE_MIN_VIEWPORT = 900; // abaixo disso, "duas páginas" vira uma página
const ARROW_SPACE = 56;

// ===== Estado =====

let settings = { ...DEFAULTS };
const state = {
  book: null, id: null,
  chapter: 0, page: 0, pages: 1, columns: 1,
  mode: 'single', W: 0, H: 0,
  renderToken: 0, ready: false,
  bookmarks: [],
};

const search = { query: '', results: [], current: -1, token: 0 };
const SEARCH_MAX = 500;

const $ = (s) => document.querySelector(s);
const viewer = $('#viewer');
const stage = $('#stage');
const frame = $('#frame');

// Velocidade de leitura (caracteres por minuto) para estimar o tempo restante
const reading = { speed: 1000, last: null, lens: [], lensFor: null, timer: null, saveTimer: null };

// Funções do leitor usadas pelos módulos de destaques, cartão e voz alta
const ctx = {
  state, frame, toast, chapterLabel, closePanels, goToPosition, displayChapter, offsetToRange,
  isOffsetVisible, offsetPage, setPage, scrollToOffset, firstVisibleOffset,
  settings: () => settings,
  setSetting(key, value) { settings[key] = value; saveSettings(); },
  async saveHighlights(list) { if (state.id) await library.update(state.id, { highlights: list }); },
  listenFrom: (chapter, offset) => ttsStartFrom(chapter, offset),
  async openShare({ text, chapter }) {
    const meta = state.id ? await library.get(state.id) : null;
    openShareCard({
      text, title: state.book.title, author: state.book.author,
      chapterLabel: chapterLabel(chapter), coverBlob: meta?.cover || null,
    });
  },
};

// ===== Inicialização =====

init();

async function init() {
  settings = { ...DEFAULTS, ...(await prefs.get('settings', {})) };
  setLanguage(settings.lang);
  translatePage();
  buildLanguageSelect();
  reading.speed = (await prefs.get('readingSpeed', 0)) || reading.speed;
  initHighlights(ctx);
  initShareCard(ctx);
  initTts(ctx);
  applyUiTheme();
  buildThemeSwatches();
  syncSettingsUi();
  bindUi();

  const id = decodeURIComponent(location.hash.slice(1));
  if (id && (await library.get(id))) openFromLibrary(id);
  else showLibrary();

  // Ponto de integração para a versão web (abrir arquivos vindos do sistema)
  window.libelia = { openFile, toast, t };
  window.dispatchEvent(new Event('libelia:ready'));
}

function saveSettings() {
  prefs.set('settings', settings);
}

// ===== Biblioteca =====

let coverUrls = [];

async function showLibrary() {
  await saveProgressNow();
  ttsStop();
  hideHlToolbar();
  state.ready = false;
  state.renderToken++;
  closePanels();
  resetSearch();
  if (state.book) { state.book.destroy(); state.book = null; }
  state.id = null;
  history.replaceState(null, '', location.pathname);
  document.body.classList.remove('has-book');
  document.title = t('appName');
  viewer.hidden = true;
  $('#statusbar').hidden = true;
  $('#library').hidden = false;
  $('#book-title').textContent = '';

  coverUrls.forEach(URL.revokeObjectURL);
  coverUrls = [];
  const books = await library.list();
  const grid = $('#book-grid');
  grid.textContent = '';
  $('#recent-heading').hidden = !books.length;

  for (const b of books) {
    const card = document.createElement('div');
    card.className = 'book-card';
    card.title = b.title;

    const cover = document.createElement('div');
    cover.className = 'book-cover';
    if (b.cover) {
      const img = document.createElement('img');
      const url = URL.createObjectURL(b.cover);
      coverUrls.push(url);
      img.src = url;
      img.alt = '';
      cover.append(img);
    } else {
      const ph = document.createElement('div');
      ph.className = 'placeholder';
      ph.textContent = b.title;
      cover.append(ph);
    }

    const meta = document.createElement('div');
    meta.className = 'book-meta';
    const ti = document.createElement('div');
    ti.className = 't';
    ti.textContent = b.title;
    const a = document.createElement('div');
    a.className = 'a';
    const pct = Math.round((b.progress?.percent || 0) * 100);
    a.textContent = [b.author, pct ? `${pct}%` : t('notStarted')].filter(Boolean).join(' · ');
    const bar = document.createElement('div');
    bar.className = 'book-bar';
    bar.innerHTML = `<div style="width:${pct}%"></div>`;
    meta.append(ti, a, bar);

    const remove = document.createElement('button');
    remove.className = 'book-remove';
    remove.title = t('removeFromLibrary');
    remove.textContent = '×';
    remove.addEventListener('click', async (e) => {
      e.stopPropagation();
      if (!confirm(t('confirmRemove', { title: b.title }))) return;
      await library.remove(b.id);
      showLibrary();
    });

    card.append(cover, meta, remove);
    card.addEventListener('click', () => openFromLibrary(b.id));
    grid.append(card);
  }
}

async function openFile(file) {
  if (!file) return;
  if (!/\.epub$/i.test(file.name) && file.type !== 'application/epub+zip') {
    toast(t('chooseEpub'));
    return;
  }
  setLoading(true, true);
  try {
    const buffer = await file.arrayBuffer();
    const book = await Book.open(buffer.slice(0));
    const id = bookId(book);
    let meta = await library.get(id);
    if (!meta) {
      meta = {
        id, title: book.title, author: book.author, size: buffer.byteLength,
        cover: await book.coverBlob().catch(() => null),
        addedAt: Date.now(), lastOpened: Date.now(), progress: null,
      };
      await library.add(meta, buffer);
    }
    await openBook(book, meta);
  } catch (err) {
    console.error(err);
    toast(t('openFailed', { msg: err.message }));
    setLoading(false);
    if (!state.book) showLibrary();
  }
}

async function openFromLibrary(id) {
  setLoading(true, true);
  try {
    const [meta, buffer] = await Promise.all([library.get(id), library.getFile(id)]);
    if (!meta || !buffer) throw new Error(t('notInLibrary'));
    const book = await Book.open(buffer);
    await openBook(book, meta);
  } catch (err) {
    console.error(err);
    toast(t('openFailed', { msg: err.message }));
    setLoading(false);
    showLibrary();
  }
}

async function openBook(book, meta) {
  if (state.book && state.book !== book) state.book.destroy();
  ttsStop();
  hideHlToolbar();
  state.book = book;
  state.id = meta.id;
  state.ready = false;
  state.chapter = 0;
  state.page = 0;
  library.update(meta.id, { lastOpened: Date.now() });
  history.replaceState(null, '', '#' + encodeURIComponent(meta.id));

  document.title = book.title;
  document.body.classList.add('has-book');
  $('#library').hidden = true;
  viewer.hidden = false;
  $('#statusbar').hidden = false;
  $('#book-title').textContent = book.author ? `${book.title} — ${book.author}` : book.title;
  $('#toc-title').textContent = book.title;
  $('#toc-author').textContent = book.author;
  buildToc();
  state.bookmarks = meta.bookmarks || [];
  renderBookmarks();
  setBookHighlights(meta.highlights);
  resetSearch();
  reading.last = null;
  measureChapterLengths(book);

  const p = meta.progress;
  const chapter = p && p.chapter < book.spine.length ? p.chapter : 0;
  await displayChapter(chapter, { fraction: p?.fraction || 0 });
}

// ===== Renderização =====

async function displayChapter(index, opts = {}) {
  const book = state.book;
  if (!book || index < 0 || index >= book.spine.length) return;
  const token = ++state.renderToken;
  hideNote();
  hideHlToolbar();
  const slow = setTimeout(() => setLoading(true), 150);
  try {
    const ch = await book.prepareChapter(index);
    if (token !== state.renderToken) return;
    await loadIntoFrame(ch, book);
    if (token !== state.renderToken) return;
    state.chapter = index;
    await layout(opts);
    applySearchHighlights();
    applyHighlights();
    ttsOnChapter();
    // Pré-carrega o próximo capítulo
    if (index + 1 < book.spine.length) book.prepareChapter(index + 1).catch(() => {});
  } catch (err) {
    console.error(err);
    toast(t('chapterFailed', { msg: err.message }));
  } finally {
    clearTimeout(slow);
    if (token === state.renderToken) setLoading(false);
  }
}

function loadIntoFrame(ch, book) {
  return new Promise((resolve) => {
    frame.addEventListener('load', () => {
      const doc = frame.contentDocument;
      doc.getElementById('__book').textContent = ch.styles.join('\n');
      const html = doc.documentElement;
      for (const [k, v] of Object.entries(ch.htmlAttrs)) html.setAttribute(k, v);
      for (const [k, v] of Object.entries(ch.bodyAttrs)) doc.body.setAttribute(k, v);
      if (!html.getAttribute('lang') && book.language) html.setAttribute('lang', book.language);

      const frag = doc.createDocumentFragment();
      for (const node of Array.from(ch.body.childNodes)) frag.append(doc.importNode(node, true));
      doc.body.append(frag);
      attachFrameListeners(doc);
      resolve();
    }, { once: true });
    frame.srcdoc = '<!DOCTYPE html><html><head><meta charset="utf-8">' +
      '<style id="__book"></style><style id="__reader"></style></head><body></body></html>';
  });
}

function effectiveMode() {
  if (settings.layout === 'double' && viewer.clientWidth < DOUBLE_MIN_VIEWPORT) return 'single';
  return settings.layout;
}

/** Aplica tamanho e CSS ao iframe e posiciona. opts: { fraction, anchor, atEnd } */
async function layout(opts = {}) {
  const doc = frame.contentDocument;
  if (!doc || !doc.body) return;
  const mode = effectiveMode();
  state.mode = mode;
  viewer.classList.toggle('paginated', mode !== 'scroll');
  viewer.classList.toggle('scroll', mode === 'scroll');
  viewer.classList.toggle('double', mode === 'double');
  syncLayoutButtons();

  const { gap, padV } = MARGINS[settings.margin] || MARGINS.normal;
  const vw = viewer.clientWidth;
  const vh = viewer.clientHeight;

  if (mode === 'scroll') {
    const W = Math.min(vw - 32, SCROLL_MAX_W);
    state.W = W;
    frame.style.width = W + 'px';
    doc.getElementById('__reader').textContent = frameCss({ mode, W, H: vh, gap, padV });
    frame.style.height = '100px';
    await waitForMedia(doc);
    fitScrollHeight();
    observeScrollHeight(doc);
    $('#chapter-prev-bar').style.visibility = state.chapter > 0 ? 'visible' : 'hidden';
    $('#chapter-next-bar').style.visibility = state.chapter < state.book.spine.length - 1 ? 'visible' : 'hidden';

    const max = viewer.scrollHeight - viewer.clientHeight;
    if (opts.offset != null) scrollToOffset(opts.offset);
    else if (opts.anchor && scrollToAnchor(opts.anchor)) { /* feito */ }
    else if (opts.atEnd) viewer.scrollTop = max;
    else viewer.scrollTop = (opts.fraction || 0) * max;
    state.pages = 1;
    state.page = 0;
  } else {
    stopObservingScrollHeight();
    const maxW = mode === 'double' ? DOUBLE_MAX_W : SINGLE_MAX_W;
    const side = vw < 640 ? 6 : ARROW_SPACE; // no celular as setas somem e a página usa a largura toda
    const W = Math.floor(Math.min(vw - side * 2, maxW) / 2) * 2;
    const H = Math.max(200, vh - 24);
    state.W = W;
    state.H = H;
    frame.style.width = W + 'px';
    frame.style.height = H + 'px';
    doc.getElementById('__reader').textContent = frameCss({ mode, W, H, gap, padV });
    await waitForMedia(doc);
    computePages();

    let page = 0;
    if (opts.offset != null) page = offsetPage(opts.offset) ?? 0;
    else if (opts.anchor) page = anchorPage(opts.anchor) ?? 0;
    else if (opts.atEnd) page = state.pages - 1;
    else if (opts.fraction) page = Math.floor(opts.fraction * state.pages + 1e-6);
    setPage(page);
  }
  state.ready = true;
  updateStatus();
}

function frameCss({ mode, W, H, gap, padV }) {
  const t = THEMES[settings.theme] || THEMES.light;
  const lines = [];
  // @namespace precisa vir antes de qualquer outra regra (inclusive @font-face)
  lines.push(`
    @namespace epub "http://www.idpf.org/2007/ops";
    ${fontFaceCss}
    /* Notas de rodapé inline ficam ocultas: são exibidas na janela flutuante */
    aside[epub|type~="footnote"], aside[epub\\:type~="footnote"], aside[role~="doc-footnote"] { display: none !important; }
    html { font-size: ${settings.fontSize}% !important; background: transparent !important; color: ${t.fg} !important; }
    body { color: ${t.fg} !important; background: transparent !important; overflow-wrap: break-word;
           -webkit-font-smoothing: antialiased; text-rendering: optimizeLegibility; }
    body :where(*:not(img, svg, svg *, video)) { color: inherit !important; background-color: transparent !important; border-color: currentColor; }
    body a[href], body a[href] * { color: ${t.link} !important; }
    ::selection { background: ${t.selection}; }
    ::highlight(epub-search) { background-color: rgba(255, 196, 0, .35); }
    ::highlight(epub-search-current) { background-color: rgba(255, 140, 0, .7); color: #000; }
    ${highlightCss(DARK_THEMES.has(settings.theme))}
    ${ttsCss(DARK_THEMES.has(settings.theme))}
    img, svg, video { max-width: 100% !important; filter: ${t.img}; }
    img { height: auto; }
    pre { white-space: pre-wrap !important; }
    table { max-width: 100%; }
  `);
  if (settings.font !== 'original') {
    lines.push(`body { font-family: ${FONTS[settings.font]} !important; }
      body :where(*:not(code, pre, kbd, samp, tt, code *, pre *)) { font-family: inherit !important; }`);
  }
  if (settings.lineHeight !== 'original') {
    lines.push(`body, body :where(p, div, li, blockquote, dd, dt, span, td) { line-height: ${settings.lineHeight} !important; }`);
  }
  if (settings.justify) {
    lines.push(`body :where(p, li, blockquote, dd) { text-align: justify !important; hyphens: auto; -webkit-hyphens: auto; }`);
  }

  if (mode === 'scroll') {
    lines.push(`
      html { overflow: hidden !important; height: auto !important; margin: 0 !important; padding: 0 !important; }
      body { margin: 0 !important; padding: ${padV}px ${gap / 2}px !important; height: auto !important;
             max-width: none !important; width: auto !important; columns: auto !important; }
      img, svg, video { max-height: ${Math.round(H * 0.9)}px !important; object-fit: contain; }
    `);
  } else {
    const n = mode === 'double' ? 2 : 1;
    lines.push(`
      html { height: ${H}px !important; width: ${W}px !important; overflow: hidden !important;
             margin: 0 !important; padding: 0 !important; }
      body { margin: 0 !important; box-sizing: border-box !important; height: ${H}px !important;
             width: auto !important; max-width: none !important; min-width: 0 !important;
             padding: ${padV}px ${gap / 2}px !important; overflow: visible !important;
             column-count: ${n} !important; column-gap: ${gap}px !important; column-fill: auto !important;
             column-rule: none !important; }
      img, svg, video { max-height: ${H - padV * 2}px !important; object-fit: contain; }
      img, svg, figure, table, pre { break-inside: avoid; }
      h1, h2, h3, h4, h5, h6 { break-after: avoid; }
    `);
  }
  return lines.join('\n');
}

async function waitForMedia(doc) {
  const imgs = Array.from(doc.images).filter((i) => !i.complete);
  const loads = imgs.map((i) => new Promise((r) => {
    i.addEventListener('load', r, { once: true });
    i.addEventListener('error', r, { once: true });
  }));
  await Promise.race([Promise.all([...loads, doc.fonts.ready]), sleep(2500)]);
  void doc.body.offsetHeight; // força o cálculo do layout
}

function computePages() {
  const doc = frame.contentDocument;
  let spacer = doc.getElementById('__spacer');
  if (spacer) spacer.remove();
  const sw = doc.scrollingElement.scrollWidth;
  state.pages = Math.max(1, Math.ceil((sw - 2) / state.W));
  const colW = state.mode === 'double' ? state.W / 2 : state.W;
  state.columns = Math.max(1, Math.ceil((sw - 2) / colW));
  // Garante área rolável suficiente para a última página ficar alinhada
  spacer = doc.createElement('div');
  spacer.id = '__spacer';
  spacer.style.cssText = `position:absolute;top:0;left:${state.pages * state.W - 1}px;width:1px;height:1px;`;
  doc.documentElement.append(spacer);
}

function setPage(p) {
  const doc = frame.contentDocument;
  const page = Math.max(0, Math.min(state.pages - 1, p));
  if (page !== state.page) { hideNote(); hideHlToolbar(); }
  state.page = page;
  if (doc) doc.scrollingElement.scrollLeft = state.page * state.W;
  updateStatus();
  saveProgress();
}

// --- Rolagem: altura do iframe acompanha o conteúdo ---
let heightObserver = null;

function fitScrollHeight() {
  const doc = frame.contentDocument;
  if (!doc || !doc.body) return;
  const h = Math.ceil(doc.body.scrollHeight);
  if (Math.abs(frame.offsetHeight - h) > 1) frame.style.height = h + 'px';
}

function observeScrollHeight(doc) {
  stopObservingScrollHeight();
  heightObserver = new doc.defaultView.ResizeObserver(() => fitScrollHeight());
  heightObserver.observe(doc.body);
}

function stopObservingScrollHeight() {
  if (heightObserver) { heightObserver.disconnect(); heightObserver = null; }
}

// --- Âncoras ---
function findAnchor(hash) {
  const doc = frame.contentDocument;
  return doc.getElementById(hash) || doc.getElementsByName(hash)[0] || null;
}

function anchorPage(hash) {
  const el = findAnchor(hash);
  if (!el) return null;
  const doc = frame.contentDocument;
  const x = el.getBoundingClientRect().left + doc.scrollingElement.scrollLeft;
  return Math.floor((x + 1) / state.W);
}

function scrollToAnchor(hash) {
  const el = findAnchor(hash);
  if (!el) return false;
  viewer.scrollTop = stage.offsetTop + frame.offsetTop + el.getBoundingClientRect().top - 16;
  return true;
}

// ===== Navegação =====

function next() {
  if (!state.book || !state.ready) return;
  if (state.mode === 'scroll') return scrollStep(1);
  if (state.page < state.pages - 1) setPage(state.page + 1);
  else nextChapter();
}

function prev() {
  if (!state.book || !state.ready) return;
  if (state.mode === 'scroll') return scrollStep(-1);
  if (state.page > 0) setPage(state.page - 1);
  else prevChapter(true);
}

function nextChapter() {
  if (state.chapter < state.book.spine.length - 1) displayChapter(state.chapter + 1, { fraction: 0 });
}

function prevChapter(atEnd = false) {
  if (state.chapter > 0) displayChapter(state.chapter - 1, atEnd ? { atEnd: true } : { fraction: 0 });
}

function scrollStep(dir) {
  const v = viewer;
  const atBottom = v.scrollTop + v.clientHeight >= v.scrollHeight - 4;
  if (dir > 0 && atBottom) return nextChapter();
  if (dir < 0 && v.scrollTop <= 0) return prevChapter(true);
  v.scrollBy({ top: dir * (v.clientHeight - 60), behavior: 'smooth' });
}

async function goToHref(href) {
  const loc = state.book.locate(href);
  if (!loc) return;
  if (loc.index === state.chapter && state.ready) {
    if (loc.hash) {
      if (state.mode === 'scroll') scrollToAnchor(loc.hash);
      else { const p = anchorPage(loc.hash); if (p != null) setPage(p); }
    } else if (state.mode === 'scroll') viewer.scrollTop = 0;
    else setPage(0);
    return;
  }
  await displayChapter(loc.index, loc.hash ? { anchor: loc.hash } : { fraction: 0 });
}

function handleLink(href) {
  if (!href) return;
  if (isExternal(href)) {
    if (/^(https?|mailto):/i.test(href)) window.open(href, '_blank', 'noopener');
    return;
  }
  const base = state.book.spine[state.chapter].path;
  const { path, hash } = resolvePath(base, href);
  goToHref(hash ? `${path}#${hash}` : path);
}

// ===== Notas de rodapé em janela flutuante =====

const OPS_NS = 'http://www.idpf.org/2007/ops';
const NOTE_TYPES = /\b(footnotes?|endnotes?|rearnotes?|note|doc-footnote|doc-endnotes?)\b/;
const NOTE_REF_TEXT = /^[[(]?\s*(\d{1,4}|[*†‡§¶#]{1,3}|[a-z]|[ivxlcdm]{1,6})\s*[\])]?$/i;
const NOTE_HINT = /(^|[^a-z])(fn|ftn|note|footnote|endnote|nota|rodape|ref)/i;

function semanticType(el) {
  if (!el || el.nodeType !== 1) return '';
  return `${el.getAttributeNS(OPS_NS, 'type') || el.getAttribute('epub:type') || ''} ${el.getAttribute('role') || ''}`;
}

function findById(root, id) {
  return (root.getElementById && root.getElementById(id)) ||
    root.querySelector(`[id="${CSS.escape(id)}"], [name="${CSS.escape(id)}"]`);
}

/** Decide se um link aponta para uma nota (e não para um capítulo/seção). */
function isNoteRef(a, target, hash) {
  if (/noteref/.test(semanticType(a))) return true;
  for (let el = target; el && el.nodeType === 1; el = el.parentElement) {
    if (NOTE_TYPES.test(semanticType(el))) return true;
  }
  const text = a.textContent.trim();
  if (!NOTE_REF_TEXT.test(text)) return false;
  const win = a.ownerDocument.defaultView;
  const sup = a.closest('sup') || a.querySelector('sup') ||
    (win && win.getComputedStyle(a).verticalAlign === 'super');
  const hint = NOTE_HINT.test(`${hash} ${a.getAttribute('class') || ''} ${a.id || ''}`);
  return !!(sup || hint);
}

/** Escolhe o bloco que contém o texto da nota. */
function noteBlock(target) {
  let el = target;
  const isBlock = (e) => /^(p|li|aside|div|dd|section|blockquote|td|footer|article|dl)$/i.test(e.localName);
  if (!isBlock(el) || el.textContent.trim().length < 4) {
    const blk = el.closest('aside, li, p, dd, blockquote, td, div, section');
    if (blk && blk.localName !== 'body') el = blk;
  }
  if (el.localName === 'body') return null;
  const len = el.textContent.trim().length;
  if (!len && !el.querySelector('img, svg')) return null;
  if (len > 5000) return null; // grande demais para ser uma nota
  return el;
}

let noteState = null;

async function handleLinkClick(a) {
  const href = a.getAttribute('href');
  if (!href || isExternal(href)) return handleLink(href);
  const base = state.book.spine[state.chapter].path;
  const { path, hash } = resolvePath(base, href);
  if (hash) {
    const full = `${path}#${hash}`;
    const loc = state.book.locate(full);
    if (loc) {
      try {
        const root = loc.index === state.chapter
          ? frame.contentDocument
          : (await state.book.prepareChapter(loc.index)).body.ownerDocument;
        const target = findById(root, hash);
        const block = target && isNoteRef(a, target, hash) && noteBlock(target);
        if (block) {
          showNote(a, block, full, state.book.spine[loc.index].path);
          return;
        }
      } catch (err) {
        console.warn('Falha ao abrir nota:', err);
      }
    }
  }
  handleLink(href);
}

function showNote(anchor, block, fullHref, notePath) {
  hideNote();
  const popup = $('#note-popup');
  const body = popup.querySelector('.note-body');
  body.textContent = '';

  const clone = document.importNode(block, true);
  // Remove ids (evita conflito com a interface) e links de volta
  clone.removeAttribute('id');
  for (const el of clone.querySelectorAll('[id]')) el.removeAttribute('id');
  for (const el of clone.querySelectorAll('a')) {
    if (/backlink/.test(semanticType(el))) el.remove();
  }
  body.append(clone);
  body.style.fontSize = Math.round(15 * settings.fontSize / 100) + 'px';
  body.scrollTop = 0;

  noteState = { fullHref, notePath, anchor };
  popup.hidden = false;
  positionNote(anchor);
  popup.querySelector('.note-goto').focus({ preventScroll: true });
}

function positionNote(anchor) {
  const popup = $('#note-popup');
  const fr = frame.getBoundingClientRect();
  const r = anchor.getBoundingClientRect();
  const link = { left: fr.left + r.left, right: fr.left + r.right, top: fr.top + r.top, bottom: fr.top + r.bottom };
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const pw = popup.offsetWidth;
  const ph = popup.offsetHeight;
  const margin = 12;

  let left = (link.left + link.right) / 2 - pw / 2;
  left = Math.max(margin, Math.min(vw - pw - margin, left));
  let top = link.bottom + 10;
  let below = true;
  if (top + ph > vh - margin && link.top - ph - 10 > margin) {
    top = link.top - ph - 10;
    below = false;
  }
  top = Math.max(margin, Math.min(vh - ph - margin, top));
  popup.style.left = left + 'px';
  popup.style.top = top + 'px';
  popup.classList.toggle('above', !below);
  popup.style.setProperty('--arrow-x', Math.max(16, Math.min(pw - 16, (link.left + link.right) / 2 - left)) + 'px');
}

function hideNote() {
  const popup = $('#note-popup');
  if (popup && !popup.hidden) popup.hidden = true;
  noteState = null;
}

function noteOpen() {
  return !!noteState;
}

function currentFraction() {
  if (state.mode === 'scroll') {
    const max = viewer.scrollHeight - viewer.clientHeight;
    return max > 0 ? viewer.scrollTop / max : 0;
  }
  return state.pages > 0 ? state.page / state.pages : 0;
}

function overallPercent() {
  const b = state.book;
  if (!b) return 0;
  const f = state.mode === 'scroll' ? currentFraction() : (state.page + 1) / state.pages;
  return Math.min(1, (b.offsets[state.chapter] + f * b.sizes[state.chapter]) / b.totalSize);
}

async function relayout() {
  if (!state.book || !state.ready) return;
  state.pendingLayout = layout({ fraction: currentFraction() });
  await state.pendingLayout;
  state.pendingLayout = null;
}

// ===== Status e progresso =====

function chapterLabel(index = state.chapter) {
  const b = state.book;
  if (!b._labels) {
    b._labels = new Map();
    const walk = (items) => items.forEach((it) => {
      if (it.href) {
        const loc = b.locate(it.href);
        if (loc && !b._labels.has(loc.index)) b._labels.set(loc.index, it.label);
      }
      walk(it.children);
    });
    walk(b.toc);
  }
  for (let i = index; i >= 0; i--) if (b._labels.has(i)) return b._labels.get(i);
  return b.title;
}

function updateStatus() {
  if (!state.book) return;
  const pct = overallPercent();
  $('#progress-fill').style.width = (pct * 100).toFixed(2) + '%';
  $('#loc-chapter').textContent = chapterLabel();

  let pageText;
  if (state.mode === 'scroll') {
    pageText = t('chapterOf', { x: state.chapter + 1, y: state.book.spine.length });
  } else if (state.mode === 'double') {
    const left = state.page * 2 + 1;
    const right = Math.min(left + 1, state.columns);
    pageText = left === right ? t('pageOf', { x: left, y: state.columns }) : t('pagesOf', { x: left, y: right, z: state.columns });
  } else {
    pageText = t('pageOf', { x: state.page + 1, y: state.pages });
  }
  $('#loc-page').textContent = `${pageText} · ${Math.round(pct * 100)}%`;

  const atStart = state.chapter === 0 && state.page === 0;
  const atEnd = state.chapter === state.book.spine.length - 1 && state.page >= state.pages - 1;
  $('#btn-prev').disabled = atStart;
  $('#btn-next').disabled = atEnd;
  highlightToc();
  updateBookmarkButton();
  scheduleReadingTime();
}

let saveTimer = null;
function saveProgress() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(saveProgressNow, 400);
}

async function saveProgressNow() {
  clearTimeout(saveTimer);
  if (!state.book || !state.id || !state.ready) return;
  await library.update(state.id, {
    progress: { chapter: state.chapter, fraction: currentFraction(), percent: overallPercent() },
    lastOpened: Date.now(),
  });
}

// ===== Sumário =====

function buildToc() {
  const container = $('#toc-list');
  container.textContent = '';
  const build = (items) => {
    const ul = document.createElement('ul');
    for (const it of items) {
      const li = document.createElement('li');
      if (it.href) {
        const a = document.createElement('a');
        a.textContent = it.label || '—';
        a.dataset.href = it.href;
        const loc = state.book.locate(it.href);
        if (loc) a.dataset.index = loc.index;
        a.addEventListener('click', () => { closePanels(); goToHref(it.href); });
        li.append(a);
      } else {
        const s = document.createElement('span');
        s.className = 'nolink';
        s.textContent = it.label;
        li.append(s);
      }
      if (it.children.length) li.append(build(it.children));
      ul.append(li);
    }
    return ul;
  };
  container.append(build(state.book.toc));
}

function highlightToc() {
  const links = Array.from(document.querySelectorAll('#toc-list a[data-index]'));
  let best = null;
  for (const a of links) {
    const i = Number(a.dataset.index);
    if (i <= state.chapter && (!best || i > Number(best.dataset.index))) best = a;
  }
  links.forEach((a) => a.classList.toggle('current', a === best));
}

// ===== Painéis e ajustes =====

function togglePanel(id) {
  const el = $(id);
  const open = el.hidden;
  closePanels();
  if (open) {
    if (id === '#settings-panel') closeSearch();
    el.hidden = false;
    $('#scrim').hidden = id !== '#toc-panel';
    if (id === '#toc-panel') {
      const cur = $('#toc-list a.current');
      if (cur) cur.scrollIntoView({ block: 'center' });
    }
    $('#btn-settings').classList.toggle('active', id === '#settings-panel');
  }
}

function closePanels() {
  $('#toc-panel').hidden = true;
  $('#settings-panel').hidden = true;
  $('#scrim').hidden = true;
  $('#btn-settings').classList.remove('active');
}

function anyPanelOpen() {
  return !$('#toc-panel').hidden || !$('#settings-panel').hidden;
}

function showTab(name) {
  document.querySelectorAll('#toc-panel .tabs button').forEach((b) =>
    b.classList.toggle('active', b.dataset.tab === name));
  $('#toc-list').hidden = name !== 'toc';
  $('#highlight-list').hidden = name !== 'highlights';
  $('#bookmark-list').hidden = name !== 'bookmarks';
}

// ===== Posições no texto =====
// Uma posição é um deslocamento (em caracteres) dentro do textContent do <body> do capítulo.
// Isso sobrevive a mudanças de fonte, margem e modo de leitura.

const textIndexCache = new WeakMap();

function textIndex(doc) {
  let idx = textIndexCache.get(doc);
  if (!idx) {
    const nodes = [];
    const starts = [];
    const walker = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_CDATA_SECTION);
    let pos = 0;
    let n;
    while ((n = walker.nextNode())) {
      const len = n.data.length;
      if (!len) continue;
      nodes.push(n);
      starts.push(pos);
      pos += len;
    }
    idx = { nodes, starts, total: pos };
    textIndexCache.set(doc, idx);
  }
  return idx;
}

function nodeAt(idx, pos) {
  let lo = 0;
  let hi = idx.nodes.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (idx.starts[mid] <= pos) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

function offsetToRange(doc, offset, length = 1) {
  const idx = textIndex(doc);
  if (!idx.nodes.length) return null;
  const start = Math.max(0, Math.min(offset, idx.total - 1));
  const end = Math.min(idx.total, start + Math.max(1, length));
  const a = nodeAt(idx, start);
  const b = nodeAt(idx, end - 1);
  const r = doc.createRange();
  r.setStart(idx.nodes[a], start - idx.starts[a]);
  r.setEnd(idx.nodes[b], end - idx.starts[b]);
  return r;
}

function rangeRect(range) {
  for (const r of range.getClientRects()) if (r.width || r.height) return r;
  return range.getBoundingClientRect();
}

function offsetPage(offset) {
  const doc = frame.contentDocument;
  const range = doc && offsetToRange(doc, offset);
  if (!range) return null;
  const x = rangeRect(range).left + 1 + doc.scrollingElement.scrollLeft;
  return Math.max(0, Math.min(state.pages - 1, Math.floor(x / state.W)));
}

/** Topo da área visível do modo rolagem, em coordenadas do iframe. */
function scrollViewTop() {
  return viewer.scrollTop - stage.offsetTop - frame.offsetTop;
}

function scrollToOffset(offset, context = 0.3) {
  const doc = frame.contentDocument;
  const range = doc && offsetToRange(doc, offset);
  if (!range) return;
  const top = rangeRect(range).top + stage.offsetTop + frame.offsetTop;
  viewer.scrollTop = top - viewer.clientHeight * context;
}

function isOffsetVisible(offset) {
  const doc = frame.contentDocument;
  const range = doc && offsetToRange(doc, offset);
  if (!range) return false;
  if (state.mode !== 'scroll') return offsetPage(offset) === state.page;
  const r = rangeRect(range);
  const top = scrollViewTop();
  return r.bottom > top && r.top < top + viewer.clientHeight;
}

/** Deslocamento do primeiro caractere visível na tela atual. */
function firstVisibleOffset() {
  const doc = frame.contentDocument;
  const idx = textIndex(doc);
  if (!idx.nodes.length) return 0;
  const scroll = state.mode === 'scroll';
  const viewTop = scroll ? scrollViewTop() : 0;
  const range = doc.createRange();
  const charRect = (node, k) => {
    range.setStart(node, k);
    range.setEnd(node, k + 1);
    return range.getBoundingClientRect();
  };
  const isAfter = (r) => (scroll ? r.bottom > viewTop + 1 : r.right > 1);
  // Espaços em branco colapsados não têm caixa; só caracteres visíveis entram na busca binária.
  const visible = (r) => r.width > 0 || r.height > 0;

  // Nós com texto visível e a posição do seu último caractere não-branco
  const cands = [];
  for (let i = 0; i < idx.nodes.length; i++) {
    const d = idx.nodes[i].data;
    let k = d.length - 1;
    while (k >= 0 && /\s/.test(d[k])) k--;
    if (k < 0) continue;
    if (!visible(charRect(idx.nodes[i], k))) continue; // nó oculto
    cands.push({ i, last: k });
  }
  if (!cands.length) return 0;

  let lo = 0;
  let hi = cands.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    const c = cands[mid];
    if (isAfter(charRect(idx.nodes[c.i], c.last))) hi = mid;
    else lo = mid + 1;
  }
  const { i } = cands[lo];
  const node = idx.nodes[i];
  const chars = [];
  for (let k = 0; k < node.data.length; k++) if (!/\s/.test(node.data[k])) chars.push(k);
  let a = 0;
  let b = chars.length - 1;
  while (a < b) {
    const mid = (a + b) >> 1;
    const r = charRect(node, chars[mid]);
    if (visible(r) && isAfter(r)) b = mid;
    else a = mid + 1;
  }
  return idx.starts[i] + chars[a];
}

async function goToPosition(chapter, offset) {
  if (state.pendingLayout) await state.pendingLayout;
  if (chapter === state.chapter && state.ready) {
    if (state.mode === 'scroll') scrollToOffset(offset);
    else setPage(offsetPage(offset) ?? 0);
    return;
  }
  return displayChapter(chapter, { offset });
}

function snippetAt(text, offset, len = 160) {
  let s = text.slice(offset, offset + len + 40).replace(/\s+/g, ' ').trim();
  if (s.length > len) s = s.slice(0, s.lastIndexOf(' ', len) > 40 ? s.lastIndexOf(' ', len) : len) + '…';
  return s;
}

// ===== Marcadores =====

function currentBookmark() {
  if (!state.book || !state.ready || !frame.contentDocument) return null;
  return state.bookmarks.find((b) => b.chapter === state.chapter && isOffsetVisible(b.offset)) || null;
}

function updateBookmarkButton() {
  const bm = currentBookmark();
  const btn = $('#btn-bookmark');
  btn.classList.toggle('active', !!bm);
  btn.setAttribute('aria-pressed', String(!!bm));
  btn.title = (bm ? t('bookmarkRemove') : t('bookmarkAdd')) + ' (M)';
  btn.setAttribute('aria-label', bm ? t('bookmarkRemove') : t('bookmarkAdd'));
  $('#bookmark-ribbon').hidden = !bm;
}

async function toggleBookmark() {
  if (!state.book || !state.ready) return;
  const existing = currentBookmark();
  if (existing) {
    state.bookmarks = state.bookmarks.filter((b) => b !== existing);
    toast(t('bookmarkRemoved'));
  } else {
    const doc = frame.contentDocument;
    const offset = firstVisibleOffset();
    state.bookmarks.push({
      id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
      chapter: state.chapter,
      offset,
      snippet: snippetAt(doc.body.textContent, offset) || chapterLabel(),
      percent: overallPercent(),
      createdAt: Date.now(),
    });
    toast(t('pageMarked'));
  }
  await persistBookmarks();
}

async function persistBookmarks() {
  state.bookmarks.sort((a, b) => a.chapter - b.chapter || a.offset - b.offset);
  renderBookmarks();
  updateBookmarkButton();
  if (state.id) await library.update(state.id, { bookmarks: state.bookmarks });
}

function renderBookmarks() {
  const list = $('#bookmark-list');
  list.textContent = '';
  $('#bm-count').textContent = state.bookmarks.length ? `(${state.bookmarks.length})` : '';
  if (!state.bookmarks.length) {
    const empty = document.createElement('div');
    empty.className = 'empty';
    empty.textContent = t('noBookmarks');
    list.append(empty);
    return;
  }
  const fmt = new Intl.DateTimeFormat(locale(), { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  for (const bm of state.bookmarks) {
    const item = document.createElement('div');
    item.className = 'bm-item';
    const ch = document.createElement('div');
    ch.className = 'bm-chapter';
    ch.textContent = chapterLabel(bm.chapter) + (bm.percent != null ? ` · ${Math.round(bm.percent * 100)}%` : '');
    const sn = document.createElement('div');
    sn.className = 'bm-snippet';
    sn.textContent = bm.snippet;
    const dt = document.createElement('div');
    dt.className = 'bm-date';
    dt.textContent = fmt.format(bm.createdAt);
    const del = document.createElement('button');
    del.className = 'bm-del';
    del.title = t('deleteBookmark');
    del.setAttribute('aria-label', t('deleteBookmark'));
    del.textContent = '×';
    del.addEventListener('click', (e) => {
      e.stopPropagation();
      state.bookmarks = state.bookmarks.filter((b) => b !== bm);
      persistBookmarks();
    });
    item.append(ch, sn, dt, del);
    item.addEventListener('click', () => { closePanels(); goToPosition(bm.chapter, bm.offset); });
    list.append(item);
  }
}

// ===== Busca =====

const foldCache = new Map();
function foldChar(c) {
  let r = foldCache.get(c);
  if (r === undefined) {
    const d = c.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
    r = d.length === 1 ? d : (d.length > 1 ? d[0] : c);
    foldCache.set(c, r);
  }
  return r;
}

/** Minúsculas e sem acentos, mantendo exatamente o mesmo comprimento do texto original. */
function fold(s) {
  return s.replace(/[^\x00-\x7f]/g, foldChar).replace(/[A-Z]/g, (c) => c.toLowerCase());
}

function escapeRe(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function searchOpen() {
  return !$('#search-panel').hidden;
}

function openSearch() {
  if (!state.book) return;
  closePanels();
  $('#search-panel').hidden = false;
  $('#btn-search').classList.add('active');
  const input = $('#search-input');
  input.focus();
  input.select();
  // Em telas largas o painel fica ao lado do texto, sem cobri-lo
  if (window.innerWidth >= 1150 && !document.body.classList.contains('search-docked')) {
    document.body.classList.add('search-docked');
    relayout();
  }
  applySearchHighlights();
}

function closeSearch() {
  if (!searchOpen()) return;
  $('#search-panel').hidden = true;
  $('#btn-search').classList.remove('active');
  if (document.body.classList.contains('search-docked')) {
    document.body.classList.remove('search-docked');
    relayout();
  }
  applySearchHighlights();
}

function resetSearch() {
  search.token++;
  search.query = '';
  search.results = [];
  search.current = -1;
  $('#search-input').value = '';
  $('#search-results').textContent = '';
  $('#search-status').textContent = t('searchHint');
  closeSearch();
}

async function runSearch(query) {
  const book = state.book;
  const token = ++search.token;
  search.query = query;
  search.results = [];
  search.current = -1;
  const container = $('#search-results');
  const status = $('#search-status');
  container.textContent = '';
  applySearchHighlights();

  const q = fold(query.trim());
  if (q.length < 2) {
    status.textContent = t('searchHint');
    return;
  }
  const re = new RegExp(q.split(/\s+/).map(escapeRe).join('\\s+'), 'g');
  status.textContent = t('searching');

  for (let i = 0; i < book.spine.length && search.results.length < SEARCH_MAX; i++) {
    const text = await book.chapterText(i);
    if (token !== search.token) return;
    const folded = fold(text);
    re.lastIndex = 0;
    const found = [];
    let m;
    while ((m = re.exec(folded)) && search.results.length + found.length < SEARCH_MAX) {
      found.push({ chapter: i, offset: m.index, length: m[0].length });
      if (!m[0].length) re.lastIndex++;
    }
    if (!found.length) continue;

    const head = document.createElement('div');
    head.className = 'sr-chapter';
    head.textContent = chapterLabel(i);
    container.append(head);
    for (const r of found) {
      r.index = search.results.length;
      r.el = renderResult(text, r);
      container.append(r.el);
      search.results.push(r);
    }
    status.textContent = t('searchingCount', { n: search.results.length });
  }

  const n = search.results.length;
  status.textContent = n === 0 ? t('noResults')
    : n >= SEARCH_MAX ? t('firstResults', { n: SEARCH_MAX })
    : n === 1 ? t('resultsOne') : t('resultsMany', { n });
  applySearchHighlights();
}

function renderResult(text, r) {
  const el = document.createElement('div');
  el.className = 'sr-item';
  const before = text.slice(Math.max(0, r.offset - 50), r.offset).replace(/\s+/g, ' ');
  const match = text.slice(r.offset, r.offset + r.length);
  const after = text.slice(r.offset + r.length, r.offset + r.length + 80).replace(/\s+/g, ' ');
  const mark = document.createElement('mark');
  mark.textContent = match;
  el.append((r.offset > 50 ? '…' : '') + before.trimStart(), mark, after.trimEnd() + '…');
  el.addEventListener('click', () => goToResult(r.index));
  return el;
}

async function goToResult(i) {
  const n = search.results.length;
  if (!n) return;
  i = ((i % n) + n) % n;
  const prevEl = search.results[search.current]?.el;
  if (prevEl) prevEl.classList.remove('current');
  search.current = i;
  const r = search.results[i];
  r.el.classList.add('current');
  r.el.scrollIntoView({ block: 'nearest' });
  $('#search-status').textContent = t('resultOf', { i: i + 1, n: n + (n >= SEARCH_MAX ? '+' : '') });
  await goToPosition(r.chapter, r.offset);
  applySearchHighlights();
}

function applySearchHighlights() {
  const win = frame.contentWindow;
  const doc = frame.contentDocument;
  if (!win || !doc || !doc.body || !win.CSS || !win.CSS.highlights) return;
  win.CSS.highlights.delete('epub-search');
  win.CSS.highlights.delete('epub-search-current');
  if (!searchOpen() || !state.ready) return;
  const all = new win.Highlight();
  const current = new win.Highlight();
  for (const r of search.results) {
    if (r.chapter !== state.chapter) continue;
    const range = offsetToRange(doc, r.offset, r.length);
    if (!range) continue;
    (r.index === search.current ? current : all).add(range);
  }
  win.CSS.highlights.set('epub-search', all);
  win.CSS.highlights.set('epub-search-current', current);
}

function applyUiTheme() {
  document.documentElement.dataset.theme = settings.theme;
}

// ===== Idioma =====

function buildLanguageSelect() {
  const btn = $('#lang-btn');
  const menu = $('#lang-menu');
  const list = $('#lang-options');
  const check = '<svg class="check" viewBox="0 0 24 24"><path d="M9.5 16.2 5.3 12l-1.4 1.4 5.6 5.6 11-11-1.4-1.4z"/></svg>';
  for (const l of LANGUAGES) {
    const o = document.createElement('button');
    o.className = 'lang-option';
    o.type = 'button';
    o.setAttribute('role', 'option');
    o.dataset.lang = l.code;
    o.innerHTML = `<span class="code">${l.code.toUpperCase()}</span><span class="name"></span>${check}`;
    o.querySelector('.name').textContent = l.name;
    o.addEventListener('click', () => { changeLanguage(l.code); closeLangMenu(true); });
    list.append(o);
  }
  syncLanguageUi();

  btn.addEventListener('click', (e) => {
    e.stopPropagation();
    if (menu.hidden) openLangMenu(); else closeLangMenu();
  });
  btn.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); e.stopPropagation(); openLangMenu(); }
  });
  menu.addEventListener('keydown', (e) => {
    const opts = [...list.children];
    const i = opts.indexOf(document.activeElement);
    if (e.key === 'ArrowDown') opts[(i + 1) % opts.length].focus();
    else if (e.key === 'ArrowUp') opts[(i - 1 + opts.length) % opts.length].focus();
    else if (e.key === 'Home') opts[0].focus();
    else if (e.key === 'End') opts[opts.length - 1].focus();
    else if (e.key === 'Escape' || e.key === 'Tab') { closeLangMenu(e.key === 'Escape'); if (e.key === 'Tab') return; }
    else if (e.key !== 'Enter' && e.key !== ' ') return;
    if (e.key !== 'Enter' && e.key !== ' ') e.preventDefault();
    e.stopPropagation();
  });
  document.addEventListener('click', (e) => { if (!e.target.closest('.lang-picker')) closeLangMenu(); });
  window.addEventListener('blur', () => closeLangMenu()); // clique dentro do livro (iframe)
}

function openLangMenu() {
  closePanels();
  $('#lang-menu').hidden = false;
  $('#lang-btn').setAttribute('aria-expanded', 'true');
  const cur = $(`.lang-option[data-lang="${getLanguage()}"]`);
  (cur || $('.lang-option')).focus();
}

function closeLangMenu(focusButton = false) {
  if ($('#lang-menu').hidden) return;
  $('#lang-menu').hidden = true;
  $('#lang-btn').setAttribute('aria-expanded', 'false');
  if (focusButton) $('#lang-btn').focus();
}

function syncLanguageUi() {
  const code = getLanguage();
  $('#lang-current').textContent = code.toUpperCase();
  document.querySelectorAll('.lang-option').forEach((o) => o.setAttribute('aria-selected', String(o.dataset.lang === code)));
}

function changeLanguage(code) {
  settings.lang = code;
  saveSettings();
  setLanguage(code);
  syncLanguageUi();
  translatePage();
  document.querySelectorAll('.theme-swatch').forEach((b) => {
    const label = t(THEMES[b.dataset.theme].label);
    b.title = label;
    b.setAttribute('aria-label', label);
  });
  syncLayoutButtons();
  if (state.book) {
    updateStatus();
    renderBookmarks();
    renderHighlightList();
    hideHlToolbar();
    if (ttsActive()) syncTtsBar();
    if (search.query) runSearch(search.query);
    else $('#search-status').textContent = t('searchHint');
  } else {
    document.title = t('appName');
    if (!$('#library').hidden) showLibrary();
  }
}

function buildThemeSwatches() {
  const list = $('#theme-list');
  for (const [key, th] of Object.entries(THEMES)) {
    const b = document.createElement('button');
    b.className = 'theme-swatch';
    b.dataset.theme = key;
    b.title = t(th.label);
    b.setAttribute('aria-label', t(th.label));
    b.style.background = th.bg;
    b.style.color = th.fg;
    b.textContent = 'Aa';
    b.addEventListener('click', () => updateSetting('theme', key));
    list.append(b);
  }
}

function syncSettingsUi() {
  document.querySelectorAll('.theme-swatch').forEach((b) => b.classList.toggle('active', b.dataset.theme === settings.theme));
  document.querySelectorAll('.choice[data-setting]').forEach((group) => {
    const val = String(settings[group.dataset.setting]);
    group.querySelectorAll('button').forEach((b) => b.classList.toggle('active', b.dataset.value === val));
  });
  $('#font-size-val').textContent = settings.fontSize + '%';
  $('#justify').checked = settings.justify;
  syncLayoutButtons();
}

function syncLayoutButtons() {
  const forced = settings.layout === 'double' && effectiveMode() === 'single';
  document.querySelectorAll('#layout-switch button').forEach((b) => {
    b.classList.toggle('active', b.dataset.layout === settings.layout);
    b.classList.toggle('forced-off', forced && b.dataset.layout === 'double');
  });
  const dbl = $('#layout-switch [data-layout="double"]');
  dbl.title = forced ? t('doubleForced') : t('double') + ' (2)';
}

function updateSetting(key, value) {
  if (settings[key] === value) return;
  settings[key] = value;
  saveSettings();
  if (key === 'theme') applyUiTheme();
  syncSettingsUi();
  relayout();
}

function changeFontSize(delta) {
  const v = Math.max(60, Math.min(250, settings.fontSize + delta));
  updateSetting('fontSize', v);
}

function toggleFullscreen() {
  if (document.fullscreenElement) document.exitFullscreen();
  else document.documentElement.requestFullscreen().catch(() => {});
}

// ===== Eventos =====

function bindUi() {
  $('#btn-library').addEventListener('click', () => showLibrary());
  $('#btn-toc').addEventListener('click', () => togglePanel('#toc-panel'));
  $('#btn-settings').addEventListener('click', (e) => { e.stopPropagation(); togglePanel('#settings-panel'); });
  $('#btn-fullscreen').addEventListener('click', toggleFullscreen);
  $('#scrim').addEventListener('click', closePanels);
  $('#toc-panel [data-close]').addEventListener('click', closePanels);
  document.querySelectorAll('#toc-panel .tabs button').forEach((b) =>
    b.addEventListener('click', () => showTab(b.dataset.tab)));

  // Marcadores
  $('#btn-bookmark').addEventListener('click', toggleBookmark);
  $('#btn-tts').addEventListener('click', () => (ttsActive() ? ttsStop() : ttsToggle()));

  // Busca
  $('#btn-search').addEventListener('click', () => (searchOpen() ? closeSearch() : openSearch()));
  $('#search-panel [data-close]').addEventListener('click', closeSearch);
  const input = $('#search-input');
  let searchTimer = null;
  input.addEventListener('input', () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => runSearch(input.value), 350);
  });
  input.addEventListener('keydown', async (e) => {
    if (e.key === 'Escape') { e.preventDefault(); closeSearch(); return; }
    if (e.key !== 'Enter') return;
    e.preventDefault();
    if (input.value !== search.query) {
      clearTimeout(searchTimer);
      await runSearch(input.value);
      goToResult(0);
    } else {
      goToResult(search.current + (e.shiftKey ? -1 : 1));
    }
  });

  $('#btn-prev').addEventListener('click', prev);
  $('#btn-next').addEventListener('click', next);
  $('#btn-chapter-prev').addEventListener('click', () => prevChapter(true));
  $('#btn-chapter-next').addEventListener('click', () => nextChapter());

  document.querySelectorAll('#layout-switch button').forEach((b) =>
    b.addEventListener('click', () => updateSetting('layout', b.dataset.layout)));
  document.querySelectorAll('.choice[data-setting]').forEach((group) =>
    group.querySelectorAll('button').forEach((b) => b.addEventListener('click', () => {
      updateSetting(group.dataset.setting, b.dataset.value);
    })));
  $('#font-dec').addEventListener('click', () => changeFontSize(-10));
  $('#font-inc').addEventListener('click', () => changeFontSize(10));
  $('#justify').addEventListener('change', (e) => updateSetting('justify', e.target.checked));

  // Fecha o popover de ajustes ao clicar fora
  document.addEventListener('click', (e) => {
    const sp = $('#settings-panel');
    if (!sp.hidden && !sp.contains(e.target) && !e.target.closest('#btn-settings')) closePanels();
    if (noteOpen() && !e.target.closest('#note-popup')) hideNote();
  });

  // Janela de nota
  const notePopup = $('#note-popup');
  notePopup.querySelector('.note-close').addEventListener('click', hideNote);
  notePopup.querySelector('.note-goto').addEventListener('click', () => {
    const href = noteState && noteState.fullHref;
    hideNote();
    if (href) goToHref(href);
  });
  notePopup.addEventListener('click', (e) => {
    const a = e.target.closest('.note-body a[href]');
    if (!a || !noteState) return;
    e.preventDefault();
    const href = a.getAttribute('href');
    if (isExternal(href)) { handleLink(href); return; }
    const { path, hash } = resolvePath(noteState.notePath, href);
    hideNote();
    goToHref(hash ? `${path}#${hash}` : path);
  });
  notePopup.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { e.stopPropagation(); hideNote(); }
  });
  notePopup.addEventListener('wheel', (e) => e.stopPropagation(), { passive: true });

  $('#progress').addEventListener('click', (e) => {
    if (!state.book) return;
    const r = e.currentTarget.getBoundingClientRect();
    jumpToPercent((e.clientX - r.left) / r.width);
  });

  // Abrir arquivo
  $('#file-input').addEventListener('change', (e) => {
    openFile(e.target.files[0]);
    e.target.value = '';
  });
  $('#dropzone').addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); $('#file-input').click(); }
  });
  window.addEventListener('dragover', (e) => { e.preventDefault(); document.body.classList.add('dragging'); });
  window.addEventListener('dragleave', (e) => { if (!e.relatedTarget) document.body.classList.remove('dragging'); });
  window.addEventListener('drop', (e) => {
    e.preventDefault();
    document.body.classList.remove('dragging');
    const file = e.dataTransfer.files[0];
    if (file) openFile(file);
  });

  document.addEventListener('keydown', onKey);
  viewer.addEventListener('wheel', onWheel, { passive: false });
  viewer.addEventListener('scroll', () => {
    if (state.mode === 'scroll' && state.ready) { hideNote(); updateStatus(); saveProgress(); }
  }, { passive: true });

  let resizeTimer = null;
  window.addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    hideNote();
    resizeTimer = setTimeout(() => { syncLayoutButtons(); relayout(); }, 150);
  });
  window.addEventListener('hashchange', () => {
    const id = decodeURIComponent(location.hash.slice(1));
    if (id && id !== state.id) openFromLibrary(id);
  });
  window.addEventListener('pagehide', () => saveProgressNow());
  document.addEventListener('visibilitychange', () => { if (document.hidden) saveProgressNow(); });
}

function attachFrameListeners(doc) {
  doc.addEventListener('keydown', onKey);
  doc.addEventListener('wheel', onWheel, { passive: false });
  attachHighlightFrame(doc);
  // Deslizar o dedo para virar a página
  let touch = null;
  doc.addEventListener('touchstart', (e) => {
    touch = e.touches.length === 1 ? { x: e.touches[0].clientX, y: e.touches[0].clientY, t: Date.now() } : null;
  }, { passive: true });
  doc.addEventListener('touchend', (e) => {
    if (!touch || state.mode === 'scroll') { touch = null; return; }
    const p = e.changedTouches[0];
    const dx = p.clientX - touch.x;
    const dy = p.clientY - touch.y;
    const quick = Date.now() - touch.t < 800;
    touch = null;
    const sel = doc.getSelection();
    if (sel && !sel.isCollapsed) return;
    if (quick && Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.5) (dx < 0 ? next() : prev());
  }, { passive: true });
  doc.addEventListener('click', (e) => {
    const a = e.target.closest && e.target.closest('a[href]');
    if (a) {
      e.preventDefault();
      handleLinkClick(a);
      return;
    }
    if (noteOpen()) { hideNote(); return; }
    if (anyPanelOpen()) { closePanels(); return; }
    const sel = doc.getSelection();
    if (sel && !sel.isCollapsed) return;
    const hl = hitHighlight(doc, e.clientX, e.clientY);
    if (hl) { openHighlight(hl); return; }
    if (hlToolbarOpen()) { hideHlToolbar(); return; }
    if (state.mode === 'scroll') return;
    const x = e.clientX / state.W;
    if (x < 0.3) prev();
    else if (x > 0.7) next();
  });
  // Mantém o alinhamento das páginas se algo rolar o iframe (ex.: Ctrl+F)
  doc.defaultView.addEventListener('scroll', () => {
    if (state.mode === 'scroll' || !state.ready) return;
    const left = doc.scrollingElement.scrollLeft;
    if (Math.abs(left - state.page * state.W) > 2) {
      setPage(Math.floor((left + state.W / 2) / state.W));
    }
  });
}

let wheelAcc = 0;
let wheelLockUntil = 0;
let lastWheel = 0;
function onWheel(e) {
  if (!state.book || state.mode === 'scroll' || viewer.hidden) return;
  e.preventDefault();
  const now = Date.now();
  if (now - lastWheel > 250) wheelAcc = 0;
  lastWheel = now;
  if (now < wheelLockUntil) return;
  wheelAcc += Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
  if (Math.abs(wheelAcc) >= 40) {
    wheelAcc > 0 ? next() : prev();
    wheelAcc = 0;
    wheelLockUntil = now + 350;
  }
}

function onKey(e) {
  if ((e.ctrlKey || e.metaKey) && !e.altKey && (e.key === 'f' || e.key === 'F') && state.book && !viewer.hidden) {
    e.preventDefault();
    openSearch();
    return;
  }
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  if (shareOpen()) { if (e.key === 'Escape') closeShareCard(); return; }
  if (e.target && e.target.closest && e.target.closest('#note-popup, #hl-toolbar, #tts-bar')) return;
  const tag = (e.target && e.target.tagName) || '';
  if (/^(INPUT|TEXTAREA|SELECT)$/.test(tag) && e.target.type !== 'checkbox') return;

  if (e.key === 'Escape') {
    if (hlToolbarOpen()) { hideHlToolbar(); e.preventDefault(); }
    else if (noteOpen()) { hideNote(); e.preventDefault(); }
    else if (anyPanelOpen()) { closePanels(); e.preventDefault(); }
    else if (searchOpen()) { closeSearch(); e.preventDefault(); }
    return;
  }
  if (e.key === '/' && state.book) { e.preventDefault(); openSearch(); return; }
  if ((e.key === 'm' || e.key === 'M') && state.book) { toggleBookmark(); return; }
  if ((e.key === 'l' || e.key === 'L') && state.book && !viewer.hidden) { ttsToggle(); return; }
  if (e.key === 'f' || e.key === 'F') { toggleFullscreen(); return; }
  if (!state.book) return;

  const scroll = state.mode === 'scroll';
  let handled = true;
  switch (e.key) {
    case 'ArrowRight': scroll ? nextChapter() : next(); break;
    case 'ArrowLeft': scroll ? prevChapter() : prev(); break;
    case 'PageDown': next(); break;
    case 'PageUp': prev(); break;
    case ' ': e.shiftKey ? prev() : next(); break;
    case 'ArrowDown': scroll ? viewer.scrollBy({ top: 80 }) : next(); break;
    case 'ArrowUp': scroll ? viewer.scrollBy({ top: -80 }) : prev(); break;
    case 'Home': scroll ? (viewer.scrollTop = 0) : setPage(0); break;
    case 'End': scroll ? (viewer.scrollTop = viewer.scrollHeight) : setPage(state.pages - 1); break;
    case 't': case 'T': togglePanel('#toc-panel'); break;
    case 'a': case 'A': togglePanel('#settings-panel'); break;
    case 'b': case 'B': showLibrary(); break;
    case '1': updateSetting('layout', 'single'); break;
    case '2': updateSetting('layout', 'double'); break;
    case '3': updateSetting('layout', 'scroll'); break;
    case '+': case '=': changeFontSize(10); break;
    case '-': changeFontSize(-10); break;
    default: handled = false;
  }
  if (handled) e.preventDefault();
}

function jumpToPercent(p) {
  const b = state.book;
  const target = Math.max(0, Math.min(0.9999, p)) * b.totalSize;
  let ch = 0;
  while (ch < b.spine.length - 1 && b.offsets[ch + 1] <= target) ch++;
  const fraction = (target - b.offsets[ch]) / b.sizes[ch];
  if (ch === state.chapter) {
    if (state.mode === 'scroll') viewer.scrollTop = fraction * (viewer.scrollHeight - viewer.clientHeight);
    else setPage(Math.floor(fraction * state.pages));
  } else {
    displayChapter(ch, { fraction });
  }
}

// ===== Tempo restante =====

/** Mede, em segundo plano, o tamanho do texto de cada capítulo. */
async function measureChapterLengths(book) {
  reading.lens = new Array(book.spine.length).fill(null);
  reading.lensFor = book;
  for (let i = 0; i < book.spine.length; i++) {
    if (reading.lensFor !== book) return;
    try { reading.lens[i] = (await book.chapterText(i)).length; } catch { reading.lens[i] = 0; }
    await sleep(15);
  }
  if (reading.lensFor === book) updateReadingTime();
}

function chapterLength(i) {
  if (reading.lens[i] != null) return reading.lens[i];
  // Estimativa pelo tamanho do arquivo enquanto o texto não foi medido
  const b = state.book;
  let chars = 0;
  let bytes = 0;
  reading.lens.forEach((n, k) => { if (n != null) { chars += n; bytes += b.sizes[k]; } });
  return Math.round(b.sizes[i] * (bytes ? chars / bytes : 0.5));
}

function scheduleReadingTime() {
  clearTimeout(reading.timer);
  reading.timer = setTimeout(updateReadingTime, 350);
}

function updateReadingTime() {
  const el = $('#loc-time');
  const doc = frame.contentDocument;
  if (!state.book || !state.ready || !doc || !doc.body) { el.textContent = ''; return; }
  const offset = firstVisibleOffset();
  const total = textIndex(doc).total;
  const now = Date.now();

  // Aprende a velocidade com o avanço real entre uma tela e outra
  const last = reading.last;
  if (last && last.id === state.id && last.chapter === state.chapter && !ttsActive()) {
    const delta = offset - last.offset;
    const minutes = (now - last.time) / 60000;
    if (delta > 40 && minutes > 0.05 && minutes < 10) {
      const rate = delta / minutes;
      if (rate > 150 && rate < 4000) {
        reading.speed = Math.round(reading.speed * 0.85 + rate * 0.15);
        clearTimeout(reading.saveTimer);
        reading.saveTimer = setTimeout(() => prefs.set('readingSpeed', reading.speed), 2000);
      }
    }
  }
  if (!last || last.id !== state.id || last.chapter !== state.chapter || offset !== last.offset) {
    reading.last = { id: state.id, chapter: state.chapter, offset, time: now };
  }

  const leftChapter = Math.max(0, total - offset);
  let leftBook = leftChapter;
  for (let i = state.chapter + 1; i < state.book.spine.length; i++) leftBook += chapterLength(i);
  const parts = [t('timeChapter', { time: formatDuration(leftChapter / reading.speed) })];
  if (state.chapter < state.book.spine.length - 1) parts.push(t('timeBook', { time: formatDuration(leftBook / reading.speed) }));
  el.textContent = parts.join(' · ');
}

function formatDuration(min) {
  if (min < 1) return t('lessThanMin');
  const m = Math.round(min);
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  const r = m % 60;
  return r ? `${h} h ${r} min` : `${h} h`;
}

// ===== Utilidades =====

function setLoading(on, full = false) {
  const el = $('#loading');
  if (on && full) { $('#library').hidden = true; viewer.hidden = false; }
  el.hidden = !on;
}

let toastTimer = null;
function toast(msg) {
  const el = $('#toast');
  el.textContent = msg;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, 4000);
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}
