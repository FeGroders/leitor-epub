// Destaques e anotações: seleção de texto, cores, notas, lista lateral e exportação.
// As posições usam o mesmo sistema dos marcadores: deslocamento em caracteres no texto do capítulo.

import { t, locale, getLanguage } from './i18n.js';

export const HL_COLORS = {
  yellow: { label: 'colorYellow', swatch: '#facc15', light: 'rgba(250, 204, 21, .42)', dark: 'rgba(250, 204, 21, .32)' },
  green: { label: 'colorGreen', swatch: '#4ade80', light: 'rgba(74, 222, 128, .38)', dark: 'rgba(74, 222, 128, .28)' },
  blue: { label: 'colorBlue', swatch: '#60a5fa', light: 'rgba(96, 165, 250, .38)', dark: 'rgba(96, 165, 250, .32)' },
  pink: { label: 'colorPink', swatch: '#f472b6', light: 'rgba(244, 114, 182, .38)', dark: 'rgba(244, 114, 182, .32)' },
};

const ICONS = {
  note: '<path d="M4 17.2V20h2.8l8.3-8.3-2.8-2.8zm13.7-7.6a1 1 0 0 0 0-1.4l-1.9-1.9a1 1 0 0 0-1.4 0l-1.5 1.5 2.8 2.8z"/>',
  copy: '<path d="M16 1H4a2 2 0 0 0-2 2v14h2V3h12zm3 4H8a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2zm0 16H8V7h11z"/>',
  define: '<path d="M18 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V4a2 2 0 0 0-2-2zM6 4h5v8l-2.5-1.5L6 12z"/>',
  translate: '<path d="m12.9 15.1-2.5-2.5v-.1A17.4 17.4 0 0 0 14.1 6H17V4h-7V2H8v2H1v2h11.2A15.7 15.7 0 0 1 9 11.4 15.6 15.6 0 0 1 6.7 8H4.7a17.5 17.5 0 0 0 3 4.4l-5.1 5 1.4 1.5 5-5 3.1 3.1zm5.6-5.1h-2L12 22h2l1.1-3h4.8l1.1 3h2zm-2.6 7 1.6-4.3 1.6 4.3z"/>',
  listen: '<path d="M3 9v6h4l5 5V4L7 9zm13.5 3A4.5 4.5 0 0 0 14 8v8a4.5 4.5 0 0 0 2.5-4zM14 3.2v2.1a7 7 0 0 1 0 13.4v2.1a9 9 0 0 0 0-17.6z"/>',
  share: '<path d="M18 16a3 3 0 0 0-2 .8L8.9 12.7a3.2 3.2 0 0 0 0-1.4L16 7.2A3 3 0 1 0 15 5l.1.7L8 9.8a3 3 0 1 0 0 4.4l7.1 4.2-.1.6a3 3 0 1 0 3-3z"/>',
  trash: '<path d="M6 19a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2V7H6zM19 4h-3.5l-1-1h-5l-1 1H5v2h14z"/>',
  download: '<path d="M5 20h14v-2H5zM19 9h-4V3H9v6H5l7 7z"/>',
};
const icon = (name) => `<svg viewBox="0 0 24 24">${ICONS[name]}</svg>`;

let ctx = null;
let list = [];          // destaques do livro aberto
let lastColor = 'yellow';
let pop = null;         // estado da barra: { mode: 'new' | 'edit', sel?, hl? }

export function initHighlights(context) {
  ctx = context;
  const bar = document.querySelector('#hl-toolbar');
  bar.addEventListener('mousedown', (e) => { if (e.target.localName !== 'textarea') e.preventDefault(); }); // não perde a seleção
  bar.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { e.stopPropagation(); hideHlToolbar(); }
  });
  document.addEventListener('click', (e) => {
    if (pop && !e.target.closest('#hl-toolbar')) hideHlToolbar();
  });
  window.addEventListener('resize', hideHlToolbar);
  document.querySelector('#viewer').addEventListener('scroll', () => { if (pop) hideHlToolbar(); }, { passive: true });
}

export function setBookHighlights(items) {
  list = (items || []).slice();
  renderHighlightList();
}

export function hlToolbarOpen() {
  return !!pop;
}

/** CSS dos destaques para o iframe, conforme o tema (claro ou escuro). */
export function highlightCss(dark) {
  const rules = Object.entries(HL_COLORS).map(([k, c]) =>
    `::highlight(hl-${k}) { background-color: ${dark ? c.dark : c.light}; }`);
  rules.push('::highlight(hl-note) { text-decoration: underline dotted 1.5px; text-underline-offset: 3px; }');
  return rules.join('\n');
}

/** Pinta os destaques do capítulo exibido usando a CSS Custom Highlight API. */
export function applyHighlights() {
  const win = ctx.frame.contentWindow;
  const doc = ctx.frame.contentDocument;
  if (!win || !doc || !doc.body || !win.CSS || !win.CSS.highlights) return;
  const groups = { note: new win.Highlight() };
  for (const k of Object.keys(HL_COLORS)) groups[k] = new win.Highlight();
  for (const h of list) {
    if (h.chapter !== ctx.state.chapter) continue;
    const r = ctx.offsetToRange(doc, h.start, h.end - h.start);
    if (!r) continue;
    (groups[h.color] || groups.yellow).add(r);
    if (h.note) groups.note.add(r);
  }
  for (const [k, hl] of Object.entries(groups)) {
    hl.priority = 0;
    win.CSS.highlights.set(`hl-${k}`, hl);
  }
}

/** Escuta a seleção de texto dentro do iframe do capítulo. */
export function attachHighlightFrame(doc) {
  const check = () => setTimeout(() => {
    const sel = doc.getSelection();
    if (!sel || sel.isCollapsed || !sel.rangeCount) return;
    const info = selectionInfo(doc, sel.getRangeAt(0));
    if (info) showForSelection(info);
  }, 10);
  doc.addEventListener('mouseup', check);
  doc.addEventListener('keyup', (e) => { if (e.shiftKey || e.key === 'Shift') check(); });
  let lastMove = 0;
  doc.addEventListener('mousemove', (e) => {
    const now = Date.now();
    if (now - lastMove < 60) return;
    lastMove = now;
    const h = hitHighlight(doc, e.clientX, e.clientY);
    doc.documentElement.style.cursor = h ? 'pointer' : '';
    if (h && h.note && !pop) showNoteTip(h, e.clientX, e.clientY);
    else hideNoteTip();
  });
  doc.addEventListener('mouseleave', hideNoteTip);
  const coarse = matchMedia('(pointer: coarse)').matches;
  let touchTimer = null;
  doc.addEventListener('selectionchange', () => {
    const sel = doc.getSelection();
    // No celular a seleção é feita com toque longo e alças: mostra a barra quando ela para de mudar
    if (coarse && sel && !sel.isCollapsed) { clearTimeout(touchTimer); touchTimer = setTimeout(check, 450); }
    if (pop && pop.mode === 'new' && (!sel || sel.isCollapsed)) hideHlToolbar();
  });
}

/** Destaque sob o ponto clicado (coordenadas do iframe), se houver. */
export function hitHighlight(doc, x, y) {
  for (const h of list) {
    if (h.chapter !== ctx.state.chapter) continue;
    const r = ctx.offsetToRange(doc, h.start, h.end - h.start);
    if (!r) continue;
    for (const rect of r.getClientRects()) {
      if (x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom) return h;
    }
  }
  return null;
}

// ----- Balão com o texto da nota -----

let tipFor = null;
function showNoteTip(h, x, y) {
  let tip = document.querySelector('#hl-tip');
  if (!tip) {
    tip = document.createElement('div');
    tip.id = 'hl-tip';
    tip.setAttribute('role', 'tooltip');
    document.body.append(tip);
  }
  if (tipFor !== h) {
    tip.textContent = '';
    const label = document.createElement('div');
    label.className = 'hl-tip-label';
    label.textContent = t('noteLabel');
    label.style.setProperty('--c', (HL_COLORS[h.color] || HL_COLORS.yellow).swatch);
    const body = document.createElement('div');
    body.className = 'hl-tip-body';
    body.textContent = h.note;
    tip.append(label, body);
    tipFor = h;
  }
  tip.hidden = false;
  const fr = ctx.frame.getBoundingClientRect();
  const px = fr.left + x;
  const py = fr.top + y;
  const w = tip.offsetWidth;
  const hgt = tip.offsetHeight;
  let left = Math.max(8, Math.min(window.innerWidth - w - 8, px - w / 2));
  let top = py + 18;
  if (top + hgt > window.innerHeight - 8) top = py - hgt - 14;
  tip.style.left = left + 'px';
  tip.style.top = top + 'px';
}

export function hideNoteTip() {
  const tip = document.querySelector('#hl-tip');
  if (tip) tip.hidden = true;
  tipFor = null;
}

export function openHighlight(h) {
  hideNoteTip();
  const doc = ctx.frame.contentDocument;
  const r = ctx.offsetToRange(doc, h.start, h.end - h.start);
  if (!r) return;
  pop = { mode: 'edit', hl: h, rect: unionRect(r) };
  renderToolbar();
}

export function hideHlToolbar() {
  hideNoteTip();
  if (!pop) return;
  pop = null;
  const bar = document.querySelector('#hl-toolbar');
  bar.hidden = true;
  bar.textContent = '';
}

// ----- Seleção → posição -----

function pointOffset(doc, node, offset) {
  const r = doc.createRange();
  r.setStart(doc.body, 0);
  r.setEnd(node, offset);
  return r.toString().length;
}

function selectionInfo(doc, range) {
  if (!doc.body.contains(range.commonAncestorContainer)) return null;
  const raw = range.toString();
  if (!raw.trim()) return null;
  let start = pointOffset(doc, range.startContainer, range.startOffset);
  let end = start + raw.length;
  start += raw.length - raw.trimStart().length;
  end -= raw.length - raw.trimEnd().length;
  const text = raw.trim();
  return { start, end, text, rect: unionRect(range) };
}

function unionRect(range) {
  const rects = [...range.getClientRects()].filter((r) => r.width || r.height);
  if (!rects.length) return range.getBoundingClientRect();
  const fr = ctx.frame.getBoundingClientRect();
  // Usa só os retângulos visíveis na página atual
  const vis = rects.filter((r) => r.right > 0 && r.left < fr.width && r.bottom > 0 && r.top < fr.height);
  const use = vis.length ? vis : rects;
  return {
    left: Math.min(...use.map((r) => r.left)), right: Math.max(...use.map((r) => r.right)),
    top: Math.min(...use.map((r) => r.top)), bottom: Math.max(...use.map((r) => r.bottom)),
  };
}

function showForSelection(info) {
  pop = { mode: 'new', sel: info, rect: info.rect };
  renderToolbar();
}

// ----- Barra flutuante -----

function renderToolbar(editingNote = false) {
  const bar = document.querySelector('#hl-toolbar');
  bar.textContent = '';
  const h = pop.mode === 'edit' ? pop.hl : null;
  const text = h ? h.text : pop.sel.text;

  if (editingNote) {
    const ta = document.createElement('textarea');
    ta.placeholder = t('notePlaceholder');
    ta.value = h?.note || '';
    ta.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) save.click();
      if (e.key === 'Escape') hideHlToolbar();
    });
    const actions = document.createElement('div');
    actions.className = 'hl-note-actions';
    const cancel = button('btn', t('cancel'), () => renderToolbar(false));
    const save = button('btn primary', t('save'), async () => {
      const note = ta.value.trim();
      const hl = pop.mode === 'edit' ? pop.hl : await createHighlight(lastColor);
      hl.note = note;
      await persist();
      hideHlToolbar();
    });
    actions.append(cancel, save);
    bar.append(ta, actions);
    show(bar);
    ta.focus();
    return;
  }

  if (h && h.note) {
    const view = document.createElement('button');
    view.className = 'hl-note-view';
    view.style.setProperty('--c', (HL_COLORS[h.color] || HL_COLORS.yellow).swatch);
    const lab = document.createElement('span');
    lab.className = 'hl-note-view-label';
    lab.textContent = t('noteLabel');
    const edit = document.createElement('span');
    edit.className = 'hl-note-view-edit';
    edit.textContent = t('editNote');
    const txt = document.createElement('span');
    txt.className = 'hl-note-view-text';
    txt.textContent = h.note;
    view.append(lab, edit, txt);
    view.title = t('editNote');
    view.addEventListener('click', (e) => { e.stopPropagation(); renderToolbar(true); });
    bar.append(view);
  }

  const row = document.createElement('div');
  row.className = 'hl-row';
  for (const [k, c] of Object.entries(HL_COLORS)) {
    const b = document.createElement('button');
    b.className = 'hl-dot' + (h && h.color === k ? ' active' : '');
    b.style.setProperty('--c', c.swatch);
    b.title = t(c.label);
    b.setAttribute('aria-label', t(c.label));
    b.addEventListener('click', async () => {
      lastColor = k;
      if (h) { h.color = k; await persist(); renderToolbar(); return; }
      const rect = pop.rect;
      const hl = await createHighlight(k);
      pop = { mode: 'edit', hl, rect };
      renderToolbar();
    });
    row.append(b);
  }
  const sep = () => Object.assign(document.createElement('span'), { className: 'hl-sep' });
  row.append(sep());
  row.append(action('note', h?.note ? t('editNote') : t('addNote'), () => renderToolbar(true), true));
  row.append(action('share', t('share'), () => {
    const chapter = h ? h.chapter : ctx.state.chapter;
    hideHlToolbar();
    ctx.openShare({ text, chapter });
  }, true));
  bar.append(row);

  const row2 = document.createElement('div');
  row2.className = 'hl-row';
  row2.append(action('copy', t('copy'), async () => {
    try { await navigator.clipboard.writeText(text); ctx.toast(t('copied')); } catch { ctx.toast(t('copyFailed')); }
    hideHlToolbar();
  }));
  row2.append(action('define', t('define'), () => { openDefinition(text); hideHlToolbar(); }));
  row2.append(action('translate', t('translate'), () => { openTranslation(text); hideHlToolbar(); }));
  row2.append(action('listen', t('listenFrom'), () => {
    const start = h ? h.start : pop.sel.start;
    const chapter = h ? h.chapter : ctx.state.chapter;
    clearSelection();
    hideHlToolbar();
    ctx.listenFrom(chapter, start);
  }));
  if (h) {
    const del = action('trash', '', async () => {
      list = list.filter((x) => x !== h);
      await persist();
      hideHlToolbar();
      ctx.toast(t('highlightDeleted'));
    });
    del.classList.add('danger');
    del.title = t('deleteHighlight');
    del.setAttribute('aria-label', t('deleteHighlight'));
    row2.append(sep(), del);
  }
  bar.append(row2);
  show(bar);
}

function action(iconName, label, fn, withLabel = false) {
  const b = document.createElement('button');
  b.className = 'hl-act';
  b.innerHTML = icon(iconName);
  if (withLabel && label) b.append(label);
  else if (label) { b.title = label; b.setAttribute('aria-label', label); }
  if (withLabel) b.title = label;
  b.addEventListener('click', (e) => { e.stopPropagation(); fn(); });
  return b;
}

function button(cls, label, fn) {
  const b = document.createElement('button');
  b.className = cls;
  b.textContent = label;
  b.addEventListener('click', (e) => { e.stopPropagation(); fn(); });
  return b;
}

function show(bar) {
  bar.hidden = false;
  const fr = ctx.frame.getBoundingClientRect();
  const r = pop.rect;
  const sel = { left: fr.left + r.left, right: fr.left + r.right, top: fr.top + r.top, bottom: fr.top + r.bottom };
  const bw = bar.offsetWidth;
  const bh = bar.offsetHeight;
  const m = 8;
  let left = (sel.left + sel.right) / 2 - bw / 2;
  left = Math.max(m, Math.min(window.innerWidth - bw - m, left));
  // No celular o menu nativo de seleção aparece em cima: a barra vai para baixo do trecho
  const below = matchMedia('(pointer: coarse)').matches;
  let top = below ? sel.bottom + 14 : sel.top - bh - 10;
  if (!below && top < 54) top = sel.bottom + 10;
  if (below && top + bh > window.innerHeight - 8) top = sel.top - bh - 14;
  top = Math.max(m, Math.min(window.innerHeight - bh - m, top));
  bar.style.left = left + 'px';
  bar.style.top = top + 'px';
}

function clearSelection() {
  const doc = ctx.frame.contentDocument;
  if (doc) doc.getSelection().removeAllRanges();
}

async function createHighlight(color) {
  const s = pop.sel;
  pop = { ...pop, mode: 'creating' }; // evita que o fim da seleção feche a barra
  const hl = {
    id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
    chapter: ctx.state.chapter, start: s.start, end: s.end, text: s.text,
    color, note: '', createdAt: Date.now(),
  };
  // Substitui destaques que se sobrepõem ao novo trecho
  list = list.filter((x) => x.chapter !== hl.chapter || x.end <= hl.start || x.start >= hl.end);
  list.push(hl);
  clearSelection();
  await persist();
  return hl;
}

async function persist() {
  list.sort((a, b) => a.chapter - b.chapter || a.start - b.start);
  applyHighlights();
  renderHighlightList();
  await ctx.saveHighlights(list);
}

// ----- Dicionário e tradução (abrem em nova aba) -----

function openDefinition(text) {
  const lang = getLanguage();
  const word = text.trim();
  const single = !/\s/.test(word);
  const clean = word.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');
  const url = single
    ? `https://${lang}.wiktionary.org/wiki/${encodeURIComponent(clean.toLowerCase())}`
    : `https://${lang}.wiktionary.org/w/index.php?search=${encodeURIComponent(word)}`;
  window.open(url, '_blank', 'noopener');
}

function openTranslation(text) {
  const url = `https://translate.google.com/?sl=auto&tl=${getLanguage()}&text=${encodeURIComponent(text.slice(0, 4500))}&op=translate`;
  window.open(url, '_blank', 'noopener');
}

// ----- Lista lateral -----

export function renderHighlightList() {
  const box = document.querySelector('#highlight-list');
  box.textContent = '';
  document.querySelector('#hl-count').textContent = list.length ? `(${list.length})` : '';
  if (!list.length) {
    const empty = document.createElement('div');
    empty.className = 'empty';
    empty.textContent = t('noHighlights');
    box.append(empty);
    return;
  }
  const head = document.createElement('div');
  head.className = 'hl-head';
  const exp = button('btn', '', exportMarkdown);
  exp.innerHTML = icon('download');
  exp.append(t('exportMd'));
  const cp = button('btn', '', copyAll);
  cp.innerHTML = icon('copy');
  cp.append(t('copyAll'));
  head.append(exp, cp);
  box.append(head);

  for (const h of list) {
    const item = document.createElement('div');
    item.className = 'hl-item';
    item.tabIndex = 0;
    item.style.setProperty('--c', (HL_COLORS[h.color] || HL_COLORS.yellow).swatch);
    const ch = document.createElement('div');
    ch.className = 'hl-chapter';
    ch.textContent = ctx.chapterLabel(h.chapter);
    const tx = document.createElement('div');
    tx.className = 'hl-text';
    tx.textContent = h.text;
    item.append(ch, tx);
    if (h.note) {
      const n = document.createElement('div');
      n.className = 'hl-note';
      n.textContent = h.note;
      item.append(n);
    }
    const tools = document.createElement('div');
    tools.className = 'hl-tools';
    const share = button('', '', () => ctx.openShare({ text: h.text, chapter: h.chapter }));
    share.innerHTML = icon('share');
    share.title = t('share');
    const del = button('', '', async () => {
      list = list.filter((x) => x !== h);
      await persist();
    });
    del.innerHTML = icon('trash');
    del.title = t('deleteHighlight');
    tools.append(share, del);
    item.append(tools);
    const go = async () => {
      ctx.closePanels();
      await ctx.goToPosition(h.chapter, h.start);
      applyHighlights();
    };
    item.addEventListener('click', go);
    item.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
    box.append(item);
  }
}

// ----- Exportação -----

function toMarkdown() {
  const b = ctx.state.book;
  const fmt = new Intl.DateTimeFormat(locale(), { day: '2-digit', month: 'long', year: 'numeric' });
  const out = [`# ${b.title}`];
  if (b.author) out.push(`*${b.author}*`);
  out.push('', `_${t('highlightsOf', { title: b.title })} · ${fmt.format(Date.now())}_`, '');
  let lastChapter = null;
  for (const h of list) {
    const label = ctx.chapterLabel(h.chapter);
    if (label !== lastChapter) { out.push(`## ${label}`, ''); lastChapter = label; }
    out.push(...h.text.split(/\n+/).map((l) => `> ${l.trim()}`), '');
    if (h.note) out.push(`**${t('noteLabel')}:** ${h.note}`, '');
  }
  return out.join('\n');
}

function exportMarkdown() {
  const md = toMarkdown();
  const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `${safeName(ctx.state.book.title)} - ${t('highlights').toLowerCase()}.md`;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  ctx.toast(t('exported'));
}

async function copyAll() {
  try { await navigator.clipboard.writeText(toMarkdown()); ctx.toast(t('copiedAll')); } catch { ctx.toast(t('copyFailed')); }
}

export function safeName(s) {
  return (s || 'livro').replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80);
}
