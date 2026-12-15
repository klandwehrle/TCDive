// Offline support.
// - Every app file is saved on the phone when the app is installed, so it opens with no signal.
// - The app always opens from the saved copy right away (no waiting on a weak signal), then quietly
//   checks for newer files in the background; updates show up the next time the app is opened.
// - Downloaded PDFs are kept in their own cache and survive app updates.
// When you change files in web-app/, bump VERSION so phones re-download everything.
const VERSION = '1.19.1';
const APP_CACHE = 'dti-app-' + VERSION;
const DOC_CACHE = 'dti-docs';
const FILES = ['./', 'index.html', 'styles.css', 'config.js', 'app.js', 'admin.js', 'docs.js', 'evals.js', 'cylinders.js', 'manifest.webmanifest',
  'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon.png', 'icons/logo-tcdr.png',
  'vendor/qrcode.js', 'vendor/jsQR.js', 'vendor/pdfjs/pdf.js', 'vendor/pdfjs/pdf.worker.js',
  'vendor/pdfjs/standard_fonts/FoxitDingbats.pfb', 'vendor/pdfjs/standard_fonts/FoxitFixed.pfb', 'vendor/pdfjs/standard_fonts/FoxitFixedBold.pfb',
  'vendor/pdfjs/standard_fonts/FoxitFixedBoldItalic.pfb', 'vendor/pdfjs/standard_fonts/FoxitFixedItalic.pfb', 'vendor/pdfjs/standard_fonts/FoxitSerif.pfb',
  'vendor/pdfjs/standard_fonts/FoxitSerifBold.pfb', 'vendor/pdfjs/standard_fonts/FoxitSerifBoldItalic.pfb', 'vendor/pdfjs/standard_fonts/FoxitSerifItalic.pfb',
  'vendor/pdfjs/standard_fonts/FoxitSymbol.pfb', 'vendor/pdfjs/standard_fonts/LiberationSans-Bold.ttf', 'vendor/pdfjs/standard_fonts/LiberationSans-BoldItalic.ttf',
  'vendor/pdfjs/standard_fonts/LiberationSans-Italic.ttf', 'vendor/pdfjs/standard_fonts/LiberationSans-Regular.ttf'];

async function precacheAll() {
  const c = await caches.open(APP_CACHE);
  let ok = 0; const failed = [];
  await Promise.all(FILES.map(async f => {
    try {
      const res = await fetch(new Request(f, { cache: 'reload' }));
      if (!res.ok) throw new Error(res.status);
      await c.put(f, res); ok++;
    } catch (e) { failed.push(f); }
  }));
  return { ok, total: FILES.length, failed };
}

self.addEventListener('install', e => {
  e.waitUntil((async () => {
    const r = await precacheAll();
    if (r.failed.length) throw new Error('Could not save: ' + r.failed.join(', ')); // keep the old version until everything is saved
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', e => {
  e.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(k => k.startsWith('dti-app-') && k !== APP_CACHE).map(k => caches.delete(k)));
    await self.clients.claim();
  })());
});

const scopePath = () => new URL(self.registration.scope).pathname;

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== location.origin) return; // the Google API is always live

  const doc = url.pathname.match(/\/__doc\/([^/]+)/);
  if (doc) {
    e.respondWith(caches.open(DOC_CACHE).then(c => c.match(scopePath() + '__doc/' + doc[1])).then(r => r ||
      new Response('<meta name=viewport content="width=device-width"><p style="font:16px sans-serif;padding:20px">This document isn’t downloaded on this phone yet. Open Documents in the app while you have signal.</p>',
        { status: 404, headers: { 'Content-Type': 'text/html; charset=utf-8' } })));
    return;
  }

  e.respondWith((async () => {
    const cache = await caches.open(APP_CACHE);
    const isNav = req.mode === 'navigate';
    const key = isNav ? './' : req;
    const cached = await cache.match(key, { ignoreSearch: true }) || (isNav && await cache.match('index.html'));
    const refresh = fetch(req, { cache: 'no-cache' }).then(res => {
      if (res && res.ok && res.type === 'basic') cache.put(isNav ? './' : req, res.clone());
      return res;
    });
    if (cached) { e.waitUntil(refresh.catch(() => {})); return cached; }
    return refresh.catch(() => new Response('Offline and this file isn’t saved yet.', { status: 503 }));
  })());
});

self.addEventListener('message', e => {
  const port = e.ports && e.ports[0];
  const reply = m => port && port.postMessage(m);
  if (e.data === 'precache') precacheAll().then(reply, err => reply({ ok: 0, total: FILES.length, failed: [String(err)] }));
  else if (e.data === 'status') caches.open(APP_CACHE).then(c => c.keys()).then(k => reply({ version: VERSION, saved: k.length, total: FILES.length }));
});
