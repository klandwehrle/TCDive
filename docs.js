/* Dive Team Inventory — documents (PDFs) and offline downloads */
'use strict';

const DOC_CACHE = 'dti-docs';
const docKey = id => new URL('__doc/' + encodeURIComponent(id), appBase()).href;
const documents = () => (S.boot && S.boot.documents) || [];
const fmtSize = n => n >= 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB';
const isIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const isStandalone = () => window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;

/** Which documents are saved on this phone: { id: version } */
async function savedDocs() {
  const out = {};
  if (!('caches' in window)) return out;
  const c = await caches.open(DOC_CACHE);
  for (const req of await c.keys()) {
    const m = req.url.match(/__doc\/([^/?]+)/);
    if (!m) continue;
    const res = await c.match(req);
    out[decodeURIComponent(m[1])] = Number(res.headers.get('X-Doc-Version') || 1);
  }
  return out;
}

const docDownloads = {};
async function downloadDoc(d) {
  if (docDownloads[d.id]) return docDownloads[d.id];
  docDownloads[d.id] = (async () => {
    const r = await api('docGet', { id: d.id }, { timeout: 180000 });
    const bin = atob(r.data);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const c = await caches.open(DOC_CACHE);
    await c.put(docKey(d.id), new Response(new Blob([bytes], { type: 'application/pdf' }), {
      headers: { 'Content-Type': 'application/pdf', 'X-Doc-Version': String(r.docVersion), 'Content-Disposition': 'inline; filename="' + (r.fileName || 'document.pdf').replace(/"/g, '') + '"' }
    }));
    return true;
  })().finally(() => { delete docDownloads[d.id]; });
  return docDownloads[d.id];
}

/** Downloads documents that are new or changed and deletes ones that were removed. Returns {done, failed}. */
let docSyncRunning = null;
async function syncDocs(force, onProgress) {
  if (!('caches' in window)) return { done: 0, failed: 0 };
  if (docSyncRunning && !force) return docSyncRunning;
  docSyncRunning = (async () => {
    const have = await savedDocs();
    const list = documents();
    const c = await caches.open(DOC_CACHE);
    for (const id of Object.keys(have)) if (!list.some(d => d.id === id)) await c.delete(docKey(id));
    const need = list.filter(d => have[d.id] !== d.version);
    let done = 0, failed = 0;
    for (const d of need) {
      if (onProgress) onProgress(done + failed, need.length, d);
      try { await downloadDoc(d); done++; } catch (e) { failed++; if (e.code === 'AUTH') break; }
    }
    if (onProgress) onProgress(need.length, need.length);
    return { done, failed, total: list.length };
  })().finally(() => { docSyncRunning = null; });
  return docSyncRunning;
}

/** Called after every successful sync (which happens every time the app opens or regains signal). */
function afterBootRefresh() { autoDownload(); }

/* ---------- Documents list ---------- */
const docCat = d => (d.category || 'General').trim() || 'General';
const docCats = () => Array.from(new Set(documents().map(docCat))).sort((a, b) => a.localeCompare(b));
const catHash = c => '#/docs/c/' + encodeURIComponent(c);

/** Category pick list with "+ New category…" (a text box appears when chosen). */
function categoryFields(current) {
  const cats = docCats();
  const opts = cats.map(c => [c, c]).concat([['__new', '+ New category…']]);
  return [{ name: 'category', label: 'Category', type: 'select', options: opts, value: current && cats.includes(current) ? current : (cats[0] || '__new') },
    { name: 'newCategory', label: 'New category name', placeholder: 'e.g. SOPs, Manuals, Dive tables' }];
}
function wireCategory(form) {
  const sel = form.querySelector('[name=category]'), box = form.querySelector('[name=newCategory]').closest('label');
  const sync = () => { box.style.display = sel.value === '__new' ? '' : 'none'; if (sel.value === '__new' && document.activeElement === sel) box.querySelector('input').focus(); };
  sel.addEventListener('change', sync); sync();
}
/** The chosen category, or '' (after showing an error) if "New category" was picked but left blank. */
function pickedCategory(form) {
  const sel = form.querySelector('[name=category]').value;
  if (sel !== '__new') return sel;
  const typed = form.querySelector('[name=newCategory]').value.trim();
  if (!typed) { toast('Type a name for the new category.', 'bad'); form.querySelector('[name=newCategory]').focus(); return ''; }
  return docCats().find(c => c.toLowerCase() === typed.toLowerCase()) || typed; // reuse an existing one if only the capitals differ
}
/** Wraps a form's submit so the category is checked first; the result lands in form.dataset.cat. */
function guardCategory(form, extraCheck) {
  wireCategory(form);
  const orig = form.onsubmit;
  form.onsubmit = e => {
    if (extraCheck && !extraCheck(e)) return;
    const c = pickedCategory(form);
    if (!c) { e.preventDefault(); return; }
    form.dataset.cat = c; window.__docCat = c; orig(e);
  };
}

function docStatusChip(have, d) {
  return have[d.id] === d.version ? '<span class="chip good">On phone</span>' : have[d.id] ? '<span class="chip warn">Update</span>' : '<span class="chip">Not saved</span>';
}

/* ---------- Documents: categories ---------- */
route(/^docs$/, async () => {
  const have = await savedDocs();
  const list = documents();
  const cats = docCats();
  const missing = list.filter(d => have[d.id] !== d.version);
  setPage('Documents', (isAdmin() ? '<div class="btns" style="margin-bottom:12px"><button class="btn primary" id="upDoc">+ Upload PDF</button></div>' : '') +
    (list.length ? '<div class="card small">' + (missing.length ? '<b>' + missing.length + ' of ' + list.length + '</b> not saved on this phone yet. <button class="linkbtn" id="dlAll">Download all</button>' :
      '✓ All ' + plural(list.length, 'document') + ' are saved on this phone and open without signal.') + '</div>' : '') +
    (cats.length ? '<div class="list">' + cats.map(cat => {
      const ds = list.filter(d => docCat(d) === cat);
      const notSaved = ds.filter(d => have[d.id] !== d.version).length;
      return '<a class="li" href="' + catHash(cat) + '"><span style="font-size:22px">📁</span><div class="grow"><div class="t">' + esc(cat) + '</div><div class="s">' + plural(ds.length, 'document') + '</div></div>' +
        (notSaved ? '<span class="chip">' + notSaved + ' not saved</span>' : '<span class="chip good">On phone</span>') + '<span class="chev">›</span></a>';
    }).join('') + '</div>' : '<div class="empty card">No documents yet.' + (isAdmin() ? ' Upload SOPs, manuals, checklists or dive tables as PDFs.' : '') + '</div>'),
  { back: '#/', refreshable: true });
  const dl = $('#dlAll');
  if (dl) dl.onclick = async () => {
    if (navigator.onLine === false) { toast('Connect to download.', 'bad'); return; }
    dl.disabled = true;
    const r = await syncDocs(true, (i, n) => { dl.textContent = 'Downloading ' + Math.min(i + 1, n) + ' of ' + n + '…'; });
    toast(r.failed ? r.failed + ' could not download — try again.' : 'All documents saved on this phone.', r.failed ? 'bad' : '');
    render();
  };
  const up = $('#upDoc');
  if (up) up.onclick = () => uploadDocFlow(null, '');
});

/* ---------- Documents in one category ---------- */
route(/^docs\/c\/(.+)$/, async (cat) => {
  const have = await savedDocs();
  const list = documents().filter(d => docCat(d) === cat);
  if (!list.length) { location.replace('#/docs'); return; }
  setPage(cat, (isAdmin() ? '<div class="btns" style="margin-bottom:12px"><button class="btn primary" id="upDoc">+ Upload PDF here</button><button class="btn" id="renCat">Rename category</button></div>' : '') +
    '<div class="list">' + list.map(d =>
      '<div class="li static"><a class="grow" style="text-decoration:none;color:inherit" href="#/doc/' + encodeURIComponent(d.id) + '"><div class="t">📄 ' + esc(d.title) + '</div><div class="s">' +
      (d.description ? esc(d.description) + ' · ' : '') + fmtSize(d.size) + ' · updated ' + fmtDate(d.updated) + '</div></a>' + docStatusChip(have, d) +
      (isAdmin() ? '<button class="btn small" data-docmenu="' + esc(d.id) + '">⋯</button>' : '') + '</div>').join('') + '</div>',
  { back: '#/docs', refreshable: true });
  const up = $('#upDoc');
  if (up) up.onclick = () => uploadDocFlow(null, cat);
  const rc = $('#renCat');
  if (rc) rc.onclick = async () => {
    const r = await formModal({ title: 'Rename category', values: { name: cat }, intro: 'Applies to all ' + plural(list.length, 'document') + ' in it. Use an existing category’s name to merge them.',
      fields: [{ name: 'name', label: 'Category name', required: true }] });
    if (!r || !needOnline() || r.name === cat) return;
    const to = docCats().find(c => c !== cat && c.toLowerCase() === r.name.toLowerCase()) || r.name; // merge into another existing category
    try {
      for (const d of list) await api('docSave', { id: d.id, category: to });
      await refreshBoot(false); toast('Category renamed.'); location.replace(catHash(to));
    } catch (err) { toast(err.message, 'bad'); }
  };
  onClick('[data-docmenu]', async (e, b) => {
    const d = list.find(x => x.id === b.dataset.docmenu);
    const r = await formModal({ title: d.title, values: { title: d.title, description: d.description }, intro: esc(d.fileName) + ' · ' + fmtSize(d.size) + ' · version ' + d.version,
      fields: [{ name: 'title', label: 'Title', required: true }].concat(categoryFields(docCat(d)), [{ name: 'description', label: 'Description', type: 'textarea', rows: 2 }]),
      actions: [{ label: 'Replace PDF', value: 'replace' }, { label: 'Remove', value: 'remove', danger: true }],
      onOpen: form => guardCategory(form) });
    const newCat = window.__docCat; window.__docCat = null;
    if (!r || !needOnline()) return;
    if (r._action === 'replace') return uploadDocFlow(d);
    if (r._action === 'remove') {
      if (!(await confirmBox('Remove <b>' + esc(d.title) + '</b>? It disappears from everyone’s phone at their next sync. The file stays in your Google Drive folder.', 'Remove', true))) return;
      try { await adminCall('docRemove', { id: d.id }, 'Removed.'); await syncDocs(true); render(); } catch (err) { /* shown */ }
      return;
    }
    try { await adminCall('docSave', { id: d.id, title: r.title, category: newCat || docCat(d), description: r.description }, 'Saved.'); render(); } catch (err) { /* shown */ }
  });
});

function readFileB64(file) {
  return new Promise((res, rej) => {
    const fr = new FileReader();
    fr.onload = () => res(String(fr.result).split(',')[1] || '');
    fr.onerror = () => rej(new Error('Could not read that file.'));
    fr.readAsDataURL(file);
  });
}

async function uploadDocFlow(existing, inCat) {
  if (!needOnline()) return;
  window.__docCat = null;
  const v = await formModal({
    title: existing ? 'Replace ' + existing.title : 'Upload a PDF', submit: 'Upload',
    intro: existing ? 'Everyone’s phone downloads the new version at their next sync.' : 'Members can open it in the app, even with no signal. Max 25 MB.',
    fields: [{ type: 'html', html: '<label class="f"><span>PDF file *</span><input type="file" id="docFile" accept="application/pdf,.pdf"></label>' }]
      .concat(existing ? [] : [{ name: 'title', label: 'Title', required: true, placeholder: 'e.g. Dive Team SOP' }]
        .concat(categoryFields(inCat), [{ name: 'description', label: 'Description', type: 'textarea', rows: 2 }])),
    onOpen: form => {
      const fi = $('#docFile', form);
      fi.onchange = () => { const t = form.elements.title; if (t && !t.value && fi.files[0]) t.value = fi.files[0].name.replace(/\.pdf$/i, '').replace(/[_-]+/g, ' '); };
      const needFile = e => { const f = fi.files[0]; if (!f) { e.preventDefault(); toast('Choose a PDF file.', 'bad'); return false; } window.__docFile = f; return true; };
      if (existing) { const orig = form.onsubmit; form.onsubmit = e => { if (needFile(e)) orig(e); }; }
      else guardCategory(form, needFile);
    }
  });
  if (v && !existing) { v.category = window.__docCat || v.category; delete v.newCategory; }
  window.__docCat = null;
  const file = window.__docFile; window.__docFile = null;
  if (!v || !file) return;
  if (!/pdf$/i.test(file.type) && !/\.pdf$/i.test(file.name)) { toast('Only PDF files can be uploaded.', 'bad'); return; }
  if (file.size > 25 * 1048576) { toast('That PDF is over 25 MB. Compress it and try again.', 'bad'); return; }
  toast('Uploading ' + fmtSize(file.size) + '…');
  try {
    const data = await readFileB64(file);
    await adminCall('docUpload', Object.assign({ fileName: file.name, data, docId: existing ? existing.id : '' }, existing ? {} : v), 'Uploaded.');
    await syncDocs(true);
    const to = existing ? catHash(docCat(existing)) : catHash(v.category);
    if (location.hash !== to) location.hash = to; else render();
  } catch (e) { /* adminCall shows it */ }
}

/* ---------- PDF viewer ---------- */
let pdfjsLib = null;
async function loadPdfJs() {
  if (pdfjsLib) return pdfjsLib;
  pdfjsLib = await import(new URL('vendor/pdfjs/pdf.js', appBase()).href);
  pdfjsLib.GlobalWorkerOptions.workerSrc = new URL('vendor/pdfjs/pdf.worker.js', appBase()).href;
  return pdfjsLib;
}

route(/^doc\/([^/]+)$/, async (id) => {
  const d = documents().find(x => x.id === id);
  const backTo = d ? catHash(docCat(d)) : '#/docs';
  if (!d) { setPage('Document', '<div class="empty card">This document was removed.</div>', { back: '#/docs' }); return; }
  setPage(d.title, '<div class="loading">Opening…</div>', { back: backTo });
  let res = await caches.open(DOC_CACHE).then(c => c.match(docKey(id)));
  const stale = res && Number(res.headers.get('X-Doc-Version') || 1) !== d.version;
  if ((!res || stale) && navigator.onLine !== false) {
    setPage(d.title, '<div class="loading">Downloading ' + fmtSize(d.size) + '…</div>', { back: backTo });
    try { await downloadDoc(d); res = await caches.open(DOC_CACHE).then(c => c.match(docKey(id))); }
    catch (e) { if (!res) { setPage(d.title, '<div class="err-msg">' + esc(e.message) + '</div>', { back: backTo }); return; } }
  }
  if (!res) { setPage(d.title, '<div class="empty card">This document isn’t saved on this phone yet. Open it once while you have signal (or use Download all).</div>', { back: backTo }); return; }
  const blob = await res.blob();
  const file = new File([blob], d.fileName || 'document.pdf', { type: 'application/pdf' });
  let zoom = 1;
  setPage(d.title, '<div class="row wrap noprint" style="margin-bottom:10px;gap:8px">' +
    '<button class="btn small" id="zOut" aria-label="Zoom out">−</button><button class="btn small" id="zIn" aria-label="Zoom in">+</button>' +
    '<span class="grow small muted" id="pgInfo"></span>' +
    (navigator.canShare && navigator.canShare({ files: [file] }) ? '<button class="btn small" id="shareDoc">' + (isIOS() ? 'Save to Files / Share' : 'Share') + '</button>' : '') +
    '<a class="btn small" id="openDoc" download="' + esc(d.fileName || 'document.pdf') + '">Open in PDF app</a></div>' +
    '<div id="pdfPages" class="pdfpages"><div class="loading">Rendering…</div></div>', { back: backTo, noVersion: true });
  const url = URL.createObjectURL(blob);
  $('#openDoc').href = url;
  const sb = $('#shareDoc');
  if (sb) sb.onclick = () => navigator.share({ files: [file], title: d.title }).catch(() => {});
  let pdf;
  try {
    const lib = await loadPdfJs();
    pdf = await lib.getDocument({ data: new Uint8Array(await blob.arrayBuffer()), isEvalSupported: false,
      standardFontDataUrl: new URL('vendor/pdfjs/standard_fonts/', appBase()).href }).promise;
  } catch (e) {
    $('#pdfPages').innerHTML = '<div class="err-msg">This phone couldn’t show the PDF inside the app (' + esc(e.message) + '). Use “Open in PDF app”.</div>';
    return;
  }
  const box = $('#pdfPages');
  $('#pgInfo').textContent = plural(pdf.numPages, 'page');
  let obs = null;
  const layout = async () => {
    if (obs) obs.disconnect();
    box.innerHTML = '';
    const first = await pdf.getPage(1);
    const base = first.getViewport({ scale: 1 });
    const width = (box.clientWidth - 28) * zoom;
    for (let n = 1; n <= pdf.numPages; n++) {
      const c = document.createElement('canvas');
      c.className = 'pdfpage'; c.dataset.n = n;
      c.style.width = width + 'px'; c.style.height = (width * base.height / base.width) + 'px';
      box.appendChild(c);
    }
    obs = new IntersectionObserver(entries => entries.forEach(async en => {
      if (!en.isIntersecting || en.target.dataset.done) return;
      const c = en.target; c.dataset.done = '1';
      const page = await pdf.getPage(+c.dataset.n);
      const vp1 = page.getViewport({ scale: 1 });
      const scale = width / vp1.width;
      const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
      const vp = page.getViewport({ scale: scale * dpr });
      c.width = Math.floor(vp.width); c.height = Math.floor(vp.height);
      c.style.height = (vp.height / dpr) + 'px';
      await page.render({ canvasContext: c.getContext('2d'), viewport: vp }).promise;
    }), { rootMargin: '600px 0px' });
    $$('.pdfpage', box).forEach(c => obs.observe(c));
  };
  await layout();
  $('#zIn').onclick = () => { zoom = Math.min(zoom + 0.5, 3); layout(); };
  $('#zOut').onclick = () => { zoom = Math.max(zoom - 0.5, 1); layout(); };
  S.cleanup = () => { if (obs) obs.disconnect(); URL.revokeObjectURL(url); pdf.destroy(); };
});

/* ---------- Automatic offline download ----------
 * Every time the app opens, comes back to the foreground, or regains signal, it quietly makes sure the app files,
 * the team's data and every PDF are saved on the phone, and records when that last fully finished.
 */
const DL = { running: false, msg: '', last: store.get('lastFullDownload', ''), error: '' };

function swMessage(msg, timeout = 120000) {
  return new Promise(async resolve => {
    if (!('serviceWorker' in navigator)) return resolve(null);
    let sw = navigator.serviceWorker.controller;
    if (!sw) { try { const reg = await Promise.race([navigator.serviceWorker.ready, new Promise(r => setTimeout(r, 8000))]); sw = reg && reg.active; } catch (e) { /* none */ } }
    if (!sw) return resolve(null);
    const ch = new MessageChannel();
    const t = setTimeout(() => resolve(null), timeout);
    ch.port1.onmessage = e => { clearTimeout(t); resolve(e.data); };
    sw.postMessage(msg, [ch.port2]);
  });
}

async function offlineStatus() {
  const app = await swMessage('status', 4000);
  const have = await savedDocs();
  const list = documents();
  let est = null, persisted = false;
  try { est = navigator.storage && navigator.storage.estimate ? await navigator.storage.estimate() : null; } catch (e) { /* ignore */ }
  try { persisted = navigator.storage && navigator.storage.persisted ? await navigator.storage.persisted() : false; } catch (e) { /* ignore */ }
  const docsSaved = list.filter(d => have[d.id] === d.version).length;
  return { app, docsSaved, docsTotal: list.length, est, persisted, data: !!S.boot, appReady: !!(app && app.saved >= app.total) };
}

function whenText(iso) {
  if (!iso) return 'never';
  const d = new Date(iso), now = new Date();
  const t = d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  const day = 864e5, start = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  if (d.getTime() >= start) return 'today ' + t;
  if (d.getTime() >= start - day) return 'yesterday ' + t;
  return fmtDate(iso) + ' ' + t;
}
const dlFresh = () => DL.last && (Date.now() - new Date(DL.last).getTime()) < 864e5;

/** One-line status used on the home screen and the Offline page. */
function dlStatusHtml() {
  if (DL.running) return '⬇️ ' + esc(DL.msg || 'Downloading for offline use…');
  if (!DL.last) return navigator.onLine === false ? '⚠️ Not downloaded yet — open the app with signal' : '⚠️ Not fully downloaded yet' + (DL.error ? ' — ' + esc(DL.error) : '');
  return (dlFresh() && !DL.error ? '✅ ' : '⚠️ ') + 'Downloaded ' + esc(whenText(DL.last)) + (DL.error ? ' · ' + esc(DL.error) : '');
}
function paintDl() {
  $$('[data-dlstatus]').forEach(el => { el.innerHTML = dlStatusHtml(); el.classList.toggle('stale', !DL.running && (!dlFresh() || !!DL.error)); });
}

let dlTimer = null;
async function autoDownload() {
  if (DL.running || !S.token || navigator.onLine === false || !apiConfigured()) return;
  DL.running = true; DL.error = ''; paintDl();
  try {
    DL.msg = 'Saving the app…'; paintDl();
    let app = await swMessage('status', 8000);
    if (app && app.saved < app.total) { await swMessage('precache'); app = await swMessage('status', 8000); }
    const appOk = !('serviceWorker' in navigator) || !app || app.saved >= app.total;
    // gear lists were just refreshed by the sync that triggered this
    const r = await syncDocs(true, (i, n, d) => { if (n) { DL.msg = 'Downloading documents ' + Math.min(i + 1, n) + ' of ' + n; paintDl(); } });
    if (!appOk) DL.error = 'some app files didn’t save';
    else if (r.failed) DL.error = plural(r.failed, 'document') + ' didn’t download';
    else {
      DL.last = new Date().toISOString(); store.set('lastFullDownload', DL.last);
      if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
    }
    if (r.done && S.refreshable && !isTyping() && !document.querySelector('.modal-back') && /^#\/(docs)?$/.test(location.hash || '#/')) render();
  } catch (e) {
    DL.error = e.network ? 'lost signal' : e.message;
  } finally {
    DL.running = false; DL.msg = ''; paintDl();
    clearTimeout(dlTimer);
    if (DL.error && navigator.onLine !== false) dlTimer = setTimeout(autoDownload, 120000); // try again in 2 minutes
  }
}
window.addEventListener('offline', paintDl);

route(/^offline$/, async () => {
  setPage('Offline status', '<div class="loading">Checking this phone…</div>', { back: '#/' });
  const s = await offlineStatus();
  const row = (ok, title, sub) => '<div class="li static"><span style="font-size:20px">' + (ok ? '✅' : '⚠️') + '</span><div class="grow"><div class="t">' + title + '</div>' + (sub ? '<div class="s">' + sub + '</div>' : '') + '</div></div>';
  setPage('Offline status', '<div class="card dlbanner" data-dlstatus style="margin-bottom:12px"></div>' +
    '<p class="small muted" style="margin:-4px 2px 12px">The app downloads everything by itself whenever it’s opened with signal — no button to press. This shows when the last complete download finished on this phone.</p>' +
    '<div class="list">' +
    (isIOS() && !isStandalone() ? row(false, 'Open the app from your home screen', 'You’re in Safari. iPhone keeps a separate copy for the home-screen app — open it from the icon with signal.') : '') +
    (!('serviceWorker' in navigator) || location.protocol !== 'https:' && !/^localhost$|^127\./.test(location.hostname) ? row(false, 'Offline mode unavailable', 'The app must be opened from its https:// address.') :
      row(s.appReady, 'App saved on this phone', s.app ? s.app.saved + ' of ' + s.app.total + ' files · version ' + esc(s.app.version) : 'Saving… (first open with signal)')) +
    row(s.data, 'Gear lists, bags & ropes', S.lastSync ? 'Updated ' + esc(whenText(S.lastSync)) : 'Not downloaded yet') +
    row(s.docsSaved === s.docsTotal, 'Documents', s.docsTotal ? s.docsSaved + ' of ' + plural(s.docsTotal, 'PDF') + ' saved' : 'No documents yet') +
    row(!S.queue.length, 'Waiting to upload', S.queue.length ? plural(S.queue.length, 'change') + ' will upload when you have signal' : 'Nothing waiting') +
    row(true, 'Storage', (s.est ? fmtSize(s.est.usage || 0) + ' used' : 'Unknown') + (s.persisted ? ' · protected from automatic cleanup' : '')) +
    '</div>' +
    '<div class="card small"><b>Good to know</b><ul style="margin:6px 0 0;padding-left:18px">' +
    '<li>Before heading somewhere with no coverage, open the app once with signal and wait for ✅.</li>' +
    '<li>On iPhone, use the home-screen icon, not a Safari tab. They keep separate copies.</li>' +
    '<li>Changes you make offline stay on this phone and upload by themselves later.</li>' +
    '<li>Reports, admin edits and signing in still need signal.</li></ul></div>', { back: '#/', refreshable: true });
  paintDl();
});
