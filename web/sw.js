// Service worker da Libelia: guarda o app para funcionar offline e recebe livros compartilhados.
// A versão e a lista de arquivos abaixo são preenchidas pelo build.py.

const VERSION = '__VERSION__';
const CACHE = `libelia-${VERSION}`;
const SHARED = 'libelia-shared';
const FILES = __FILES__;

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) {
      if (key.startsWith('libelia-') && key !== CACHE && key !== SHARED) await caches.delete(key);
    }
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  const url = new URL(req.url);
  if (url.origin !== location.origin) return;

  // "Compartilhar" do Android: guarda o arquivo e abre o app para lê-lo
  if (req.method === 'POST' && url.pathname.endsWith('/share-target')) {
    event.respondWith((async () => {
      try {
        const form = await req.formData();
        const file = form.get('book');
        if (file && file.size) {
          const cache = await caches.open(SHARED);
          await cache.put('shared-book', new Response(file, {
            headers: { 'Content-Type': file.type || 'application/epub+zip', 'X-File-Name': encodeURIComponent(file.name || 'livro.epub') },
          }));
        }
      } catch { /* abre o app mesmo assim */ }
      return Response.redirect(new URL('./?shared=1', self.registration.scope).href, 303);
    })());
    return;
  }

  if (req.method !== 'GET') return;

  // Páginas: sempre a versão guardada do app (funciona sem internet)
  if (req.mode === 'navigate') {
    event.respondWith((async () => {
      const cached = await caches.match(new URL('./', self.registration.scope).href, { ignoreSearch: true });
      return cached || fetch(req);
    })());
    return;
  }

  event.respondWith((async () => {
    const cached = await caches.match(req, { ignoreSearch: true });
    if (cached) return cached;
    const res = await fetch(req);
    if (res.ok && res.type === 'basic') {
      const copy = res.clone();
      caches.open(CACHE).then((c) => c.put(req, copy));
    }
    return res;
  })());
});
