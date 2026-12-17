// Parser de EPUB 2/3: metadados, spine, sumário, capa e preparação dos capítulos.
import { ZipArchive } from './zip.js';

const XHTML_NS = 'http://www.w3.org/1999/xhtml';
const XLINK_NS = 'http://www.w3.org/1999/xlink';
const VALID_PAR = /^(defer\s+)?(none|x(Min|Mid|Max)Y(Min|Mid|Max))(\s+(meet|slice))?$/;

const MIME = {
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp',
  svg: 'image/svg+xml', bmp: 'image/bmp', avif: 'image/avif',
  css: 'text/css', xhtml: 'application/xhtml+xml', html: 'text/html', htm: 'text/html',
  ttf: 'font/ttf', otf: 'font/otf', woff: 'font/woff', woff2: 'font/woff2',
  mp3: 'audio/mpeg', m4a: 'audio/mp4', mp4: 'video/mp4', ogg: 'audio/ogg', webm: 'video/webm',
};

export function isExternal(href) {
  return /^[a-z][a-z0-9+.-]*:/i.test(href);
}

/** Resolve `rel` relativo ao arquivo `base` dentro do EPUB. Retorna { path, hash }. */
export function resolvePath(base, rel) {
  const u = new URL(rel, 'https://epub.invalid/' + encodeURI(base));
  return {
    path: safeDecode(u.pathname.slice(1)),
    hash: u.hash ? safeDecode(u.hash.slice(1)) : '',
  };
}

function safeDecode(s) {
  try { return decodeURIComponent(s); } catch { return s; }
}

function parseXml(text, type = 'application/xml') {
  const doc = new DOMParser().parseFromString(text, type);
  if (doc.getElementsByTagName('parsererror').length) return null;
  return doc;
}

function byTag(root, name) {
  return Array.from(root.getElementsByTagNameNS('*', name));
}

function firstText(root, name) {
  const el = byTag(root, name)[0];
  return el ? el.textContent.trim() : '';
}

export class Book {
  static async open(buffer) {
    const book = new Book(new ZipArchive(buffer), buffer.byteLength);
    await book._load();
    return book;
  }

  constructor(zip, byteLength) {
    this.zip = zip;
    this.byteLength = byteLength;
    this.urlCache = new Map();
    this.cssCache = new Map();
    this.chapterCache = new Map();
  }

  async _load() {
    const container = parseXml(await this.zip.text('META-INF/container.xml'));
    const rootfile = container && byTag(container, 'rootfile')[0];
    if (!rootfile) throw new Error('EPUB sem META-INF/container.xml válido.');
    this.opfPath = safeDecode(rootfile.getAttribute('full-path'));

    const opf = parseXml(await this.zip.text(this.opfPath));
    if (!opf) throw new Error('Não foi possível ler o arquivo OPF do EPUB.');

    const metadata = byTag(opf, 'metadata')[0] || opf;
    this.title = firstText(metadata, 'title') || 'Sem título';
    this.author = byTag(metadata, 'creator').map((e) => e.textContent.trim()).filter(Boolean).join(', ');
    this.language = firstText(metadata, 'language');
    this.identifier = firstText(metadata, 'identifier');

    // Manifest
    this.manifest = new Map();
    for (const item of byTag(opf, 'item')) {
      const href = item.getAttribute('href');
      if (!href) continue;
      this.manifest.set(item.getAttribute('id'), {
        id: item.getAttribute('id'),
        path: resolvePath(this.opfPath, href).path,
        type: item.getAttribute('media-type') || '',
        properties: (item.getAttribute('properties') || '').split(/\s+/),
      });
    }
    this.typeByPath = new Map([...this.manifest.values()].map((i) => [i.path, i.type]));

    // Spine
    const spineEl = byTag(opf, 'spine')[0];
    this.spine = [];
    for (const ref of byTag(opf, 'itemref')) {
      const item = this.manifest.get(ref.getAttribute('idref'));
      if (!item) continue;
      this.spine.push({ path: item.path, type: item.type, linear: ref.getAttribute('linear') !== 'no' });
    }
    if (!this.spine.length) throw new Error('O EPUB não tem capítulos (spine vazia).');

    // Pesos para cálculo de progresso global
    this.sizes = this.spine.map((s) => Math.max(1, this.zip.size(s.path)));
    this.totalSize = this.sizes.reduce((a, b) => a + b, 0);
    this.offsets = [];
    let acc = 0;
    for (const s of this.sizes) { this.offsets.push(acc); acc += s; }

    // Sumário
    this.toc = [];
    try {
      const nav = [...this.manifest.values()].find((i) => i.properties.includes('nav'));
      if (nav) this.toc = await this._parseNav(nav.path);
      if (!this.toc.length) {
        const ncxId = spineEl && spineEl.getAttribute('toc');
        const ncx = (ncxId && this.manifest.get(ncxId)) ||
          [...this.manifest.values()].find((i) => i.type === 'application/x-dtbncx+xml');
        if (ncx) this.toc = await this._parseNcx(ncx.path);
      }
    } catch (err) {
      console.warn('Falha ao ler sumário:', err);
    }
    if (!this.toc.length) {
      this.toc = this.spine.map((s, i) => ({ label: `Seção ${i + 1}`, href: s.path, children: [] }));
    }

    // Capa
    this.coverPath = null;
    const coverItem = [...this.manifest.values()].find((i) => i.properties.includes('cover-image'));
    if (coverItem) this.coverPath = coverItem.path;
    else {
      const meta = byTag(metadata, 'meta').find((m) => m.getAttribute('name') === 'cover');
      const item = meta && this.manifest.get(meta.getAttribute('content'));
      if (item && item.type.startsWith('image/')) this.coverPath = item.path;
      else {
        const guess = [...this.manifest.values()].find((i) => i.type.startsWith('image/') && /cover/i.test(i.id + i.path));
        if (guess) this.coverPath = guess.path;
      }
    }
  }

  async _parseNav(path) {
    const text = await this.zip.text(path);
    const doc = parseXml(text, 'application/xhtml+xml') || new DOMParser().parseFromString(text, 'text/html');
    const navs = byTag(doc, 'nav');
    const nav = navs.find((n) => (n.getAttribute('epub:type') || n.getAttributeNS('http://www.idpf.org/2007/ops', 'type') || '').includes('toc')) || navs[0];
    if (!nav) return [];
    const walk = (ol) => {
      const out = [];
      for (const li of Array.from(ol.children).filter((c) => c.localName === 'li')) {
        const a = Array.from(li.children).find((c) => c.localName === 'a' || c.localName === 'span');
        const sub = Array.from(li.children).find((c) => c.localName === 'ol');
        const href = a && a.getAttribute('href');
        out.push({
          label: (a ? a.textContent : li.textContent).replace(/\s+/g, ' ').trim(),
          href: href ? this._joinHref(path, href) : null,
          children: sub ? walk(sub) : [],
        });
      }
      return out;
    };
    const ol = byTag(nav, 'ol')[0];
    return ol ? walk(ol) : [];
  }

  async _parseNcx(path) {
    const doc = parseXml(await this.zip.text(path));
    if (!doc) return [];
    const navMap = byTag(doc, 'navMap')[0];
    if (!navMap) return [];
    const walk = (parent) => Array.from(parent.children)
      .filter((c) => c.localName === 'navPoint')
      .map((np) => {
        const label = Array.from(np.children).find((c) => c.localName === 'navLabel');
        const content = Array.from(np.children).find((c) => c.localName === 'content');
        const src = content && content.getAttribute('src');
        return {
          label: label ? label.textContent.replace(/\s+/g, ' ').trim() : '',
          href: src ? this._joinHref(path, src) : null,
          children: walk(np),
        };
      });
    return walk(navMap);
  }

  _joinHref(base, href) {
    const { path, hash } = resolvePath(base, href);
    return hash ? `${path}#${hash}` : path;
  }

  /** Converte "caminho#ancora" em { index, hash } da spine. */
  locate(href) {
    const [path, ...rest] = href.split('#');
    const hash = rest.join('#');
    let index = this.spine.findIndex((s) => s.path === path);
    if (index < 0) index = this.spine.findIndex((s) => s.path.toLowerCase() === path.toLowerCase());
    return index < 0 ? null : { index, hash };
  }

  mimeFor(path) {
    const known = this.typeByPath.get(path);
    if (known) return known;
    const ext = path.split('.').pop().toLowerCase();
    return MIME[ext] || 'application/octet-stream';
  }

  async resourceUrl(path) {
    if (this.urlCache.has(path)) return this.urlCache.get(path);
    const promise = (async () => {
      if (!this.zip.has(path)) return '';
      if (this.mimeFor(path) === 'text/css') {
        const css = await this.processCss(path);
        return URL.createObjectURL(new Blob([css], { type: 'text/css' }));
      }
      return URL.createObjectURL(await this.zip.blob(path, this.mimeFor(path)));
    })();
    this.urlCache.set(path, promise);
    return promise;
  }

  async coverUrl() {
    return this.coverPath ? this.resourceUrl(this.coverPath) : '';
  }

  async coverBlob() {
    if (!this.coverPath || !this.zip.has(this.coverPath)) return null;
    return this.zip.blob(this.coverPath, this.mimeFor(this.coverPath));
  }

  /** Lê um CSS do livro e reescreve url(...) e @import para blobs. */
  async processCss(path, depth = 0) {
    if (this.cssCache.has(path)) return this.cssCache.get(path);
    if (!this.zip.has(path) || depth > 5) return '';
    const raw = await this.zip.text(path);
    const css = await this.rewriteCss(raw, path, depth);
    this.cssCache.set(path, css);
    return css;
  }

  async rewriteCss(css, basePath, depth = 0) {
    // @import inline
    const importRe = /@import\s+(?:url\(\s*)?(['"]?)([^'")\s;]+)\1\s*\)?[^;]*;/g;
    const imports = [...css.matchAll(importRe)];
    for (const m of imports) {
      if (isExternal(m[2])) continue;
      const inner = await this.processCss(resolvePath(basePath, m[2]).path, depth + 1);
      css = css.replace(m[0], inner);
    }
    const urlRe = /url\(\s*(['"]?)([^'")]+?)\1\s*\)/g;
    const found = [...new Set([...css.matchAll(urlRe)].map((m) => m[2]))];
    const map = new Map();
    for (const ref of found) {
      if (isExternal(ref) || ref.startsWith('#')) continue;
      const url = await this.resourceUrl(resolvePath(basePath, ref).path);
      if (url) map.set(ref, url);
    }
    return css.replace(urlRe, (all, q, ref) => (map.has(ref) ? `url("${map.get(ref)}")` : all));
  }

  /** Prepara um capítulo: estilos + elementos <html>/<body> já com recursos reescritos. */
  async prepareChapter(index) {
    if (this.chapterCache.has(index)) return this.chapterCache.get(index);
    const promise = this._prepareChapter(index);
    this.chapterCache.set(index, promise);
    // Mantém só alguns capítulos em cache
    if (this.chapterCache.size > 6) this.chapterCache.delete(this.chapterCache.keys().next().value);
    return promise;
  }

  async _parseChapterDoc(path) {
    const text = await this.zip.text(path);
    let doc = parseXml(text, 'application/xhtml+xml');
    if (!doc || doc.documentElement.namespaceURI !== XHTML_NS || !byTag(doc, 'body')[0]) {
      doc = new DOMParser().parseFromString(text, 'text/html');
    }
    // Remove conteúdo ativo
    for (const el of byTag(doc, 'script')) el.remove();
    for (const sel of ['iframe', 'object', 'embed']) for (const el of byTag(doc, sel)) el.remove();
    return doc;
  }

  /**
   * Texto do capítulo, idêntico ao textContent do <body> renderizado
   * (usado pela busca e pelos marcadores para localizar posições).
   */
  async chapterText(index) {
    if (!this.textCache) this.textCache = new Map();
    if (this.textCache.has(index)) return this.textCache.get(index);
    const doc = await this._parseChapterDoc(this.spine[index].path);
    for (const el of Array.from(doc.getElementsByTagName('*'))) {
      if (el.localName === 'link' || (el.localName === 'style' && !el.closest('svg'))) el.remove();
    }
    const body = doc.body || byTag(doc, 'body')[0] || doc.documentElement;
    const text = body.textContent;
    this.textCache.set(index, text);
    return text;
  }

  async _prepareChapter(index) {
    const { path } = this.spine[index];
    const doc = await this._parseChapterDoc(path);
    const root = doc.documentElement;
    const body = doc.body || byTag(doc, 'body')[0] || root;
    for (const el of doc.getElementsByTagName('*')) {
      for (const attr of Array.from(el.attributes)) {
        if (/^on/i.test(attr.name)) el.removeAttribute(attr.name);
      }
    }

    // Estilos, na ordem do documento
    const styles = [];
    const styleNodes = Array.from(doc.getElementsByTagName('*')).filter((el) =>
      (el.localName === 'link' && /stylesheet/i.test(el.getAttribute('rel') || '')) || el.localName === 'style');
    for (const el of styleNodes) {
      if (el.localName === 'link') {
        const href = el.getAttribute('href');
        if (href && !isExternal(href)) styles.push(await this.processCss(resolvePath(path, href).path));
      } else if (el.closest && !el.closest('svg')) {
        styles.push(await this.rewriteCss(el.textContent, path));
      } else {
        continue;
      }
      el.remove();
    }

    // Recursos com src
    const rewrite = async (el, attr, ns = null) => {
      const val = ns ? el.getAttributeNS(ns, attr) : el.getAttribute(attr);
      if (!val || isExternal(val) || val.startsWith('#')) return;
      const url = await this.resourceUrl(resolvePath(path, val).path);
      if (!url) return;
      if (ns) el.setAttributeNS(ns, 'xlink:' + attr, url);
      else el.setAttribute(attr, url);
    };
    const jobs = [];
    for (const el of doc.getElementsByTagName('*')) {
      // Valores inválidos (ex.: preserveAspectRatio="yes") geram erros no console do Chrome
      const par = el.getAttribute('preserveAspectRatio');
      if (par != null && !VALID_PAR.test(par.trim())) el.removeAttribute('preserveAspectRatio');
      switch (el.localName) {
        case 'img':
          jobs.push(rewrite(el, 'src'));
          el.removeAttribute('srcset');
          break;
        case 'image':
          jobs.push(rewrite(el, 'href'));
          jobs.push(rewrite(el, 'href', XLINK_NS));
          break;
        case 'video': case 'audio': case 'source': case 'track':
          jobs.push(rewrite(el, 'src'));
          if (el.localName === 'video') jobs.push(rewrite(el, 'poster'));
          break;
        case 'a':
          if (/^\s*javascript:/i.test(el.getAttribute('href') || '')) el.removeAttribute('href');
          break;
      }
      const style = el.getAttribute && el.getAttribute('style');
      if (style && style.includes('url(')) {
        jobs.push(this.rewriteCss(style, path).then((s) => el.setAttribute('style', s)));
      }
    }
    await Promise.all(jobs);

    return {
      index,
      path,
      styles,
      htmlAttrs: copyAttrs(root),
      bodyAttrs: copyAttrs(body),
      body,
      isXhtml: body.namespaceURI === XHTML_NS,
    };
  }

  destroy() {
    for (const p of this.urlCache.values()) p.then((u) => u && URL.revokeObjectURL(u));
    this.urlCache.clear();
    this.chapterCache.clear();
  }
}

function copyAttrs(el) {
  const out = {};
  for (const name of ['class', 'dir', 'lang', 'xml:lang', 'style']) {
    const v = el.getAttribute(name);
    if (v) out[name === 'xml:lang' ? 'lang' : name] = v;
  }
  return out;
}

/** Gera um id estável para o livro. */
export function bookId(book) {
  const s = `${book.identifier}|${book.title}|${book.byteLength}`;
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return 'b' + (h >>> 0).toString(36) + book.byteLength.toString(36);
}
