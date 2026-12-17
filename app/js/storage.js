// Biblioteca (IndexedDB) e preferências (chrome.storage, com fallback para localStorage).

const DB_NAME = 'epub-reader';
const DB_VERSION = 1;

let dbPromise = null;

function openDb() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains('books')) db.createObjectStore('books', { keyPath: 'id' });
        if (!db.objectStoreNames.contains('files')) db.createObjectStore('files');
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  return dbPromise;
}

async function tx(stores, mode, fn) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const t = db.transaction(stores, mode);
    let result;
    Promise.resolve(fn(t)).then((r) => { result = r; });
    t.oncomplete = () => resolve(result);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  });
}

function req(r) {
  return new Promise((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

export const library = {
  async list() {
    const books = await tx(['books'], 'readonly', (t) => req(t.objectStore('books').getAll()));
    return books.sort((a, b) => (b.lastOpened || 0) - (a.lastOpened || 0));
  },
  async get(id) {
    return tx(['books'], 'readonly', (t) => req(t.objectStore('books').get(id)));
  },
  async getFile(id) {
    return tx(['files'], 'readonly', (t) => req(t.objectStore('files').get(id)));
  },
  async add(meta, buffer) {
    return tx(['books', 'files'], 'readwrite', (t) => {
      t.objectStore('books').put(meta);
      t.objectStore('files').put(buffer, meta.id);
    });
  },
  async update(id, patch) {
    return tx(['books'], 'readwrite', async (t) => {
      const store = t.objectStore('books');
      const cur = await req(store.get(id));
      if (cur) store.put({ ...cur, ...patch });
    });
  },
  async remove(id) {
    return tx(['books', 'files'], 'readwrite', (t) => {
      t.objectStore('books').delete(id);
      t.objectStore('files').delete(id);
    });
  },
};

const hasChromeStorage = typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local;

export const prefs = {
  async get(key, fallback) {
    if (hasChromeStorage) {
      const r = await chrome.storage.local.get(key);
      return r[key] ?? fallback;
    }
    try {
      const v = localStorage.getItem(key);
      return v == null ? fallback : JSON.parse(v);
    } catch {
      return fallback;
    }
  },
  async set(key, value) {
    if (hasChromeStorage) return chrome.storage.local.set({ [key]: value });
    localStorage.setItem(key, JSON.stringify(value));
  },
};
