// Recursos só da versão web: modo offline, instalação e abrir livros vindos do sistema
// ("Abrir com" no computador e "Compartilhar" no Android).

const ready = new Promise((resolve) => {
  if (window.libelia) resolve(window.libelia);
  else window.addEventListener('libelia:ready', () => resolve(window.libelia), { once: true });
});

// Funcionar offline
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('sw.js').catch((err) => console.warn('Service worker não registrado:', err));
}

// Pede ao navegador para não apagar a biblioteca quando faltar espaço
async function persist() {
  try {
    if (navigator.storage && navigator.storage.persist && !(await navigator.storage.persisted())) {
      await navigator.storage.persist();
    }
  } catch { /* opcional */ }
}
const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
if (standalone) persist();
document.querySelector('#file-input')?.addEventListener('change', persist);

// Botão de instalar (Chrome, Edge, Android) e instruções para iPhone/iPad
const box = document.querySelector('#install-box');
const btn = document.querySelector('#install-btn');
const ios = document.querySelector('#install-ios');
let deferred = null;
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  deferred = e;
  if (!standalone) { box.hidden = false; btn.hidden = false; }
});
btn?.addEventListener('click', async () => {
  if (!deferred) return;
  deferred.prompt();
  await deferred.userChoice.catch(() => {});
  deferred = null;
  box.hidden = true;
});
window.addEventListener('appinstalled', () => { box.hidden = true; });
const isIos = /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
if (isIos && !standalone) { box.hidden = false; ios.hidden = false; }

// Arquivo aberto pelo sistema ("Abrir com" → Libelia, no app instalado no computador)
if ('launchQueue' in window) {
  window.launchQueue.setConsumer(async (params) => {
    if (!params.files || !params.files.length) return;
    const app = await ready;
    const file = await params.files[0].getFile();
    app.openFile(file);
  });
}

// Livro recebido pelo "Compartilhar" do Android (guardado pelo service worker)
if (new URLSearchParams(location.search).has('shared')) {
  (async () => {
    const app = await ready;
    try {
      const cache = await caches.open('libelia-shared');
      const res = await cache.match('shared-book');
      if (res) {
        const name = decodeURIComponent(res.headers.get('X-File-Name') || 'livro.epub');
        const blob = await res.blob();
        await cache.delete('shared-book');
        app.openFile(new File([blob], name, { type: 'application/epub+zip' }));
      }
    } catch {
      app.toast(app.t('sharedOpenFailed'));
    }
    history.replaceState(null, '', location.pathname + location.hash);
  })();
}
