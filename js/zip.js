// Leitor de ZIP mínimo, sem dependências: usa DecompressionStream nativo do Chrome.

const SIG_EOCD = 0x06054b50;
const SIG_CENTRAL = 0x02014b50;
const SIG_LOCAL = 0x04034b50;

export class ZipArchive {
  constructor(buffer) {
    this.buffer = buffer;
    this.view = new DataView(buffer);
    this.entries = new Map();
    this.lowerIndex = new Map();
    this._readDirectory();
  }

  _readDirectory() {
    const v = this.view;
    const len = v.byteLength;
    let eocd = -1;
    const stop = Math.max(0, len - 22 - 0xffff);
    for (let i = len - 22; i >= stop; i--) {
      if (v.getUint32(i, true) === SIG_EOCD) { eocd = i; break; }
    }
    if (eocd < 0) throw new Error('O arquivo não é um EPUB/ZIP válido.');

    const count = v.getUint16(eocd + 10, true);
    let off = v.getUint32(eocd + 16, true);
    const utf8 = new TextDecoder('utf-8');

    for (let n = 0; n < count; n++) {
      if (v.getUint32(off, true) !== SIG_CENTRAL) throw new Error('Diretório ZIP corrompido.');
      const method = v.getUint16(off + 10, true);
      const csize = v.getUint32(off + 20, true);
      const usize = v.getUint32(off + 24, true);
      const nameLen = v.getUint16(off + 28, true);
      const extraLen = v.getUint16(off + 30, true);
      const commentLen = v.getUint16(off + 32, true);
      const localOff = v.getUint32(off + 42, true);
      const name = utf8.decode(new Uint8Array(this.buffer, off + 46, nameLen));
      if (!name.endsWith('/')) {
        const entry = { name, method, csize, usize, localOff };
        this.entries.set(name, entry);
        this.lowerIndex.set(name.toLowerCase(), entry);
      }
      off += 46 + nameLen + extraLen + commentLen;
    }
  }

  _entry(path) {
    return this.entries.get(path) || this.lowerIndex.get(path.toLowerCase()) || null;
  }

  has(path) {
    return !!this._entry(path);
  }

  size(path) {
    const e = this._entry(path);
    return e ? e.usize : 0;
  }

  async bytes(path) {
    const e = this._entry(path);
    if (!e) throw new Error(`Arquivo não encontrado no EPUB: ${path}`);
    const v = this.view;
    if (v.getUint32(e.localOff, true) !== SIG_LOCAL) throw new Error(`Entrada ZIP inválida: ${path}`);
    const nameLen = v.getUint16(e.localOff + 26, true);
    const extraLen = v.getUint16(e.localOff + 28, true);
    const start = e.localOff + 30 + nameLen + extraLen;
    const raw = new Uint8Array(this.buffer, start, e.csize);

    if (e.method === 0) return raw.slice();
    if (e.method === 8) {
      const stream = new Blob([raw]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
      return new Uint8Array(await new Response(stream).arrayBuffer());
    }
    throw new Error(`Método de compressão não suportado (${e.method}) em ${path}`);
  }

  async text(path) {
    return new TextDecoder('utf-8').decode(await this.bytes(path));
  }

  async blob(path, type = '') {
    return new Blob([await this.bytes(path)], { type });
  }
}
