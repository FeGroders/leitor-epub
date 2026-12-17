// Leitura em voz alta com a síntese de voz do navegador (Web Speech API).
// Lê frase por frase, destaca a frase atual e vira a página sozinho.

import { t, locale } from './i18n.js';

const RATES = [0.75, 1, 1.25, 1.5, 1.75, 2];
const synth = window.speechSynthesis;

let ctx = null;
const tts = {
  active: false,   // barra visível
  playing: false,
  chapter: -1,
  segs: [],
  i: 0,
  token: 0,
  utter: null,     // mantém referência (evita coleta de lixo no Chrome)
  advancing: false,
};

export function initTts(context) {
  ctx = context;
  const $ = (s) => document.querySelector(s);
  $('#tts-play').addEventListener('click', () => (tts.playing ? pause() : resume()));
  $('#tts-prev').addEventListener('click', () => jump(-1));
  $('#tts-next').addEventListener('click', () => jump(1));
  $('#tts-close').addEventListener('click', ttsStop);
  $('#tts-rate').addEventListener('click', () => {
    const cur = ctx.settings().ttsRate || 1;
    const next = RATES[(RATES.indexOf(cur) + 1) % RATES.length] || 1;
    ctx.setSetting('ttsRate', next);
    syncBar();
    if (tts.playing) restartCurrent();
  });
  $('#tts-voice-btn').addEventListener('click', (e) => {
    e.stopPropagation();
    const menu = $('#tts-voice-menu');
    if (menu.hidden) openVoiceMenu(); else closeVoiceMenu();
  });
  $('#tts-voice-menu').addEventListener('keydown', (e) => {
    const opts = [...$('#tts-voice-menu').querySelectorAll('.lang-option')];
    const i = opts.indexOf(document.activeElement);
    if (e.key === 'ArrowDown') opts[(i + 1) % opts.length]?.focus();
    else if (e.key === 'ArrowUp') opts[(i - 1 + opts.length) % opts.length]?.focus();
    else if (e.key === 'Escape') { closeVoiceMenu(); $('#tts-voice-btn').focus(); }
    else return;
    e.preventDefault();
    e.stopPropagation();
  });
  document.addEventListener('click', (e) => { if (!e.target.closest('#tts-voice-menu, #tts-voice-btn')) closeVoiceMenu(); });
  $('#tts-bar').addEventListener('keydown', (e) => { if (e.key === ' ' || e.key.startsWith('Arrow')) e.stopPropagation(); });
  if (synth) synth.addEventListener('voiceschanged', () => { if (tts.active) syncBar(); });
  window.addEventListener('pagehide', () => synth && synth.cancel());
}

export function ttsCss(dark) {
  return `::highlight(epub-tts) { background-color: ${dark ? 'rgba(142,162,255,.32)' : 'rgba(79,70,229,.18)'}; }`;
}

export function ttsActive() {
  return tts.active;
}

/** Botão da barra / tecla L: inicia na tela atual, pausa ou retoma. */
export function ttsToggle() {
  if (!synth) { ctx.toast(t('ttsNoVoices')); return; }
  if (!tts.active) return ttsStartFrom(ctx.state.chapter, ctx.firstVisibleOffset());
  if (tts.playing) pause(); else resume();
}

export async function ttsStartFrom(chapter, offset) {
  if (!synth) { ctx.toast(t('ttsNoVoices')); return; }
  if (chapter !== ctx.state.chapter) {
    tts.advancing = true;
    await ctx.displayChapter(chapter, { offset });
    tts.advancing = false;
  }
  tts.active = true;
  tts.chapter = chapter;
  buildSegments();
  tts.i = Math.max(0, tts.segs.findIndex((s) => s.end > offset));
  if (tts.i < 0) tts.i = 0;
  document.querySelector('#tts-bar').hidden = false;
  document.querySelector('#btn-tts').classList.add('active');
  tts.playing = true;
  syncBar();
  speak(true);
}

export function ttsStop() {
  tts.token++;
  tts.active = false;
  tts.playing = false;
  if (synth) synth.cancel();
  clearMark();
  closeVoiceMenu();
  document.querySelector('#tts-bar').hidden = true;
  document.querySelector('#btn-tts').classList.remove('active');
}

/** Chamado depois que um capítulo é exibido. */
export function ttsOnChapter() {
  if (!tts.active) return;
  if (!tts.advancing && ctx.state.chapter !== tts.chapter) { ttsStop(); return; }
  if (tts.playing && ctx.state.chapter === tts.chapter) markCurrent();
}

// ----- Segmentação -----

function buildSegments() {
  const doc = ctx.frame.contentDocument;
  const text = doc.body.textContent;
  const lang = ctx.state.book.language || document.documentElement.lang;
  const segs = [];
  let seg;
  try {
    seg = new Intl.Segmenter(lang, { granularity: 'sentence' });
  } catch {
    seg = new Intl.Segmenter(undefined, { granularity: 'sentence' });
  }
  for (const s of seg.segment(text)) {
    let start = s.index;
    let end = s.index + s.segment.length;
    while (start < end && /\s/.test(text[start])) start++;
    while (end > start && /\s/.test(text[end - 1])) end--;
    if (end - start < 1 || !/[\p{L}\p{N}]/u.test(text.slice(start, end))) continue;
    // Frases muito longas são divididas (algumas vozes cortam falas longas)
    while (end - start > 260) {
      const chunk = text.slice(start, start + 260);
      let cut = Math.max(chunk.lastIndexOf(', '), chunk.lastIndexOf('; '), chunk.lastIndexOf(': '), chunk.lastIndexOf(' — '));
      if (cut < 80) cut = chunk.lastIndexOf(' ');
      if (cut < 40) cut = 260;
      segs.push({ start, end: start + cut + 1 });
      start += cut + 1;
      while (start < end && /\s/.test(text[start])) start++;
    }
    if (end > start) segs.push({ start, end });
  }
  tts.segs = segs.map((x) => ({ ...x, text: text.slice(x.start, x.end) }));
}

// ----- Reprodução -----

function speak(first = false) {
  const token = ++tts.token;
  synth.cancel();
  if (!tts.playing) return;
  if (tts.i >= tts.segs.length) { nextChapter(token); return; }
  const doc = ctx.frame.contentDocument;
  const seg = tts.segs[tts.i];
  const range = ctx.offsetToRange(doc, seg.start, seg.end - seg.start);
  if (!range || !hasBox(range)) { tts.i++; speak(first); return; } // texto oculto (ex.: notas)

  follow(seg, first);
  mark(range);

  const u = new SpeechSynthesisUtterance(seg.text);
  const voice = currentVoice();
  if (voice) { u.voice = voice; u.lang = voice.lang; } else if (ctx.state.book.language) u.lang = ctx.state.book.language;
  u.rate = ctx.settings().ttsRate || 1;
  u.onend = () => {
    if (token !== tts.token || !tts.playing) return;
    tts.i++;
    speak();
  };
  u.onerror = (e) => {
    if (token !== tts.token || e.error === 'interrupted' || e.error === 'canceled') return;
    tts.i++;
    speak();
  };
  tts.utter = u;
  // O Chrome às vezes ignora speak() logo depois de cancel()
  setTimeout(() => { if (token === tts.token && tts.playing) synth.speak(u); }, 30);
}

function hasBox(range) {
  for (const r of range.getClientRects()) if (r.width || r.height) return true;
  return false;
}

/** Mantém a frase lida na tela, a menos que o leitor tenha ido para outro lugar. */
function follow(seg, force) {
  const prev = tts.segs[tts.i - 1];
  const watching = force || !prev || ctx.isOffsetVisible(prev.start) || ctx.isOffsetVisible(Math.max(prev.start, prev.end - 1));
  if (!watching || ctx.isOffsetVisible(seg.start)) return;
  if (ctx.state.mode === 'scroll') ctx.scrollToOffset(seg.start, 0.3);
  else { const p = ctx.offsetPage(seg.start); if (p != null) ctx.setPage(p); }
}

async function nextChapter(token) {
  const b = ctx.state.book;
  if (tts.chapter + 1 >= b.spine.length) {
    ctx.toast(t('ttsEnd'));
    ttsStop();
    return;
  }
  tts.advancing = true;
  await ctx.displayChapter(tts.chapter + 1, { fraction: 0 });
  tts.advancing = false;
  if (token !== tts.token || !tts.playing) return;
  tts.chapter = ctx.state.chapter;
  buildSegments();
  tts.i = 0;
  speak(true);
}

function pause() {
  tts.playing = false;
  tts.token++;
  synth.cancel();
  syncBar();
}

function resume() {
  if (ctx.state.chapter !== tts.chapter) return ttsStartFrom(ctx.state.chapter, ctx.firstVisibleOffset());
  tts.playing = true;
  syncBar();
  speak(true);
}

function restartCurrent() {
  speak(true);
}

function jump(d) {
  tts.i = Math.max(0, Math.min(tts.segs.length - 1, tts.i + d));
  if (!tts.playing) { tts.playing = true; syncBar(); }
  speak(true);
}

// ----- Destaque da frase -----

function mark(range) {
  const win = ctx.frame.contentWindow;
  if (!win || !win.CSS || !win.CSS.highlights) return;
  const h = new win.Highlight(range);
  h.priority = 2;
  win.CSS.highlights.set('epub-tts', h);
}

function markCurrent() {
  const seg = tts.segs[tts.i];
  if (!seg) return;
  const r = ctx.offsetToRange(ctx.frame.contentDocument, seg.start, seg.end - seg.start);
  if (r) mark(r);
}

function clearMark() {
  const win = ctx.frame.contentWindow;
  if (win && win.CSS && win.CSS.highlights) win.CSS.highlights.delete('epub-tts');
}

// ----- Vozes -----

function voicesForBook() {
  const all = synth ? synth.getVoices() : [];
  const lang = (ctx.state.book?.language || document.documentElement.lang || '').toLowerCase();
  const base = lang.split('-')[0];
  let list = all.filter((v) => v.lang.toLowerCase().split(/[-_]/)[0] === base);
  if (!list.length) list = all.slice();
  const score = (v) => (v.localService ? 0 : 2) + (v.lang.toLowerCase().replace('_', '-') === lang ? 0 : 1);
  return list.sort((a, b) => score(a) - score(b) || a.name.localeCompare(b.name));
}

function currentVoice() {
  const list = voicesForBook();
  const saved = ctx.settings().ttsVoice;
  return list.find((v) => v.voiceURI === saved) || list.find((v) => v.localService) || list[0] || null;
}

function shortName(v) {
  return v.name.replace(/^(Microsoft|Google)\s+/, '').replace(/\s+-\s+.*$/, '').replace(/\s*\(.*?\)\s*/g, ' ').trim();
}

function openVoiceMenu() {
  const menu = document.querySelector('#tts-voice-menu');
  menu.textContent = '';
  const head = document.createElement('div');
  head.className = 'lang-menu-head';
  head.textContent = t('ttsVoice');
  menu.append(head);
  const cur = currentVoice();
  const list = voicesForBook();
  if (!list.length) {
    const e = document.createElement('div');
    e.className = 'empty';
    e.textContent = t('ttsNoVoices');
    menu.append(e);
  }
  for (const v of list) {
    const o = document.createElement('button');
    o.className = 'lang-option';
    o.type = 'button';
    o.setAttribute('role', 'option');
    o.setAttribute('aria-selected', String(v === cur));
    const code = document.createElement('span');
    code.className = 'code';
    code.textContent = v.lang.split(/[-_]/).pop().toUpperCase().slice(0, 3);
    const name = document.createElement('span');
    name.className = 'name';
    name.textContent = shortName(v);
    o.append(code, name);
    if (!v.localService) {
      const tag = document.createElement('span');
      tag.className = 'tag';
      tag.textContent = t('ttsOnline');
      tag.title = t('ttsOnlineHint');
      o.append(tag);
      o.title = t('ttsOnlineHint');
    }
    o.insertAdjacentHTML('beforeend', '<svg class="check" viewBox="0 0 24 24"><path d="M9.5 16.2 5.3 12l-1.4 1.4 5.6 5.6 11-11-1.4-1.4z"/></svg>');
    o.addEventListener('click', () => {
      ctx.setSetting('ttsVoice', v.voiceURI);
      closeVoiceMenu();
      syncBar();
      if (tts.playing) restartCurrent();
    });
    menu.append(o);
  }
  menu.hidden = false;
  document.querySelector('#tts-voice-btn').setAttribute('aria-expanded', 'true');
  (menu.querySelector('[aria-selected="true"]') || menu.querySelector('.lang-option'))?.focus();
}

function closeVoiceMenu() {
  const menu = document.querySelector('#tts-voice-menu');
  if (!menu || menu.hidden) return;
  menu.hidden = true;
  document.querySelector('#tts-voice-btn').setAttribute('aria-expanded', 'false');
}

// ----- Barra -----

export function syncBar() {
  const $ = (s) => document.querySelector(s);
  $('#tts-play .i-play').style.display = tts.playing ? 'none' : '';
  $('#tts-play .i-pause').style.display = tts.playing ? '' : 'none';
  const label = tts.playing ? t('ttsPause') : t('ttsPlay');
  $('#tts-play').title = label + ' (L)';
  $('#tts-play').setAttribute('aria-label', label);
  const rate = ctx.settings().ttsRate || 1;
  $('#tts-rate').textContent = `${rate.toLocaleString(locale())}×`;
  const v = currentVoice();
  $('#tts-voice-name').textContent = v ? shortName(v) : '—';
}
