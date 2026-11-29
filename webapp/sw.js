const CACHE = 'ssot-app-v1';
const ASSETS = [
  '/webapp/',
  '/webapp/index.html',
  '/webapp/css/app.css',
  '/webapp/js/firebase-config.js',
  '/webapp/js/auth.js',
  '/webapp/js/app.js',
  '/webapp/manifest.json',
  '/webapp/favicon.ico'
];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(ASSETS)));
});

self.addEventListener('fetch', e => {
  e.respondWith(
    caches.match(e.request).then(r => r || fetch(e.request))
  );
});