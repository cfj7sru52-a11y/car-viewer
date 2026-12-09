// アプリ本体をキャッシュして、電波がなくても開けるようにする。
// ファイルを更新したら VERSION を上げる。
const VERSION = 'v1.1.3'; // app.js の APP_VERSION と合わせる
const CACHE = 'car-viewer-' + VERSION;
const ASSETS = [
  './', 'index.html', 'style.css', 'db.js', 'records.js', 'tires.js', 'wash.js', 'chemicals.js', 'ocr.js', 'app.js', 'manifest.webmanifest',
  'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon.png',
];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(ASSETS.map(u => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k.startsWith('car-viewer-') && k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// ネットワーク優先、つながらなければキャッシュ。
// GitHub Pages は10分間ブラウザにキャッシュさせるため、cache: 'no-cache' で毎回サーバーに新しい版があるか確かめる
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  // レシート読み取り用の大きなファイルはキャッシュしない（ブラウザと Tesseract.js 自身が保存する）
  if (url.pathname.includes('/vendor/')) return;
  e.respondWith(
    fetch(e.request, { cache: 'no-cache' })
      .then(res => {
        // 正常に取れたものだけ保存する（一時的なエラーのページで、保存済みのアプリを上書きしない）
        if (res.ok) {
          const copy = res.clone();
          e.waitUntil(caches.open(CACHE).then(c => c.put(e.request, copy)));
        }
        return res;
      })
      .catch(() => caches.match(e.request, { ignoreSearch: true }))
  );
});
