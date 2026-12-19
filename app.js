/* Dive Team Inventory — phone app (core, member screens, sync) */
'use strict';

const APP_BUILD = '1.24';
const CFG = window.APP_CONFIG || {};

/* ---------- small helpers ---------- */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
const esc = s => String(s === undefined || s === null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const store = {
  get(k, d) { try { const v = localStorage.getItem('dti_' + k); return v === null ? d : JSON.parse(v); } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem('dti_' + k, JSON.stringify(v)); } catch (e) { toast('Phone storage is full — sync soon.', 'bad'); } },
  del(k) { try { localStorage.removeItem('dti_' + k); } catch (e) { /* ignore */ } }
};
const uid = p => p + '-' + Date.now().toString(36).toUpperCase() + Math.random().toString(36).slice(2, 8).toUpperCase();
const todayISO = () => { const d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };
function fmtDate(v) {
  if (!v) return '';
  const d = /^\d{4}-\d\d-\d\d$/.test(v) ? new Date(v + 'T12:00:00') : new Date(v);
  return isNaN(d) ? String(v) : d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}
function fmtDT(v) {
  if (!v) return '';
  const d = new Date(v);
  return isNaN(d) ? String(v) : d.toLocaleString(undefined, { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' });
}
const plural = (n, w, pl) => n + ' ' + (n === 1 ? w : (pl || w + 's'));
const byName = (a, b) => String(a.Name).localeCompare(String(b.Name));

/* ---------- state ---------- */
const S = {
  token: store.get('token', ''),
  boot: store.get('boot', null),
  queue: store.get('queue', []),
  failed: store.get('failed', []),
  drafts: store.get('drafts', {}),
  lastSync: store.get('lastSync', ''),
  syncing: false,
  syncError: '',
  memberView: null,
  cleanup: null,
  refreshable: false
};
const me = () => (S.boot && S.boot.user) || {};
const isAdmin = () => !!me().isAdmin;
const st = () => (S.boot && S.boot.structure) || { agencies: [], vehicles: [], compartments: [], bags: [], items: [], large: [], ropes: [] };
const settings = () => (S.boot && S.boot.settings) || { appName: 'Dive Team Inventory', owners: ['TCSO', 'LFD'], ropeTypes: [], useTypes: [] };

/* ---------- server ---------- */
function apiConfigured() { return CFG.API_URL && !/XXXXXXXX/.test(CFG.API_URL) && /^https?:\/\//.test(CFG.API_URL); }
async function api(action, data = {}, opts = {}) {
  if (!apiConfigured()) throw new Error('The app is not connected to the sheet yet: put the Web app URL in config.js.');
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), opts.timeout || 45000);
  let res;
  try {
    res = await fetch(CFG.API_URL, {
      method: 'POST', redirect: 'follow', signal: ctrl.signal,
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(Object.assign({ action, token: S.token }, data))
    });
  } catch (e) {
    const er = new Error(navigator.onLine === false ? 'No connection right now.' : 'Could not reach the server. If you have signal, open Connection help.');
    er.network = true; throw er;
  } finally { clearTimeout(timer); }
  let j;
  try { j = await res.json(); } catch (e) {
    const er = new Error('Could not reach the server (unexpected reply). Open Connection help.'); er.network = true; throw er;
  }
  if (!j.ok) {
    const er = new Error(j.error || 'Something went wrong.'); er.code = j.code;
    if (j.code === 'AUTH') signOutLocal(true);
    throw er;
  }
  return j;
}

function saveBoot() { store.set('boot', S.boot); }
async function refreshBoot(rerender = true) {
  if (!S.token) return;
  const r = await api('bootstrap');
  S.boot = r;
  // keep local optimistic changes for anything still waiting to upload
  S.queue.forEach(op => applyLocal(op, true));
  saveBoot();
  S.lastSync = new Date().toISOString(); store.set('lastSync', S.lastSync);
  S.syncError = '';
  document.title = settings().appName;
  $('#appName').textContent = settings().appName;
  updatePill();
  if (typeof afterBootRefresh === 'function') afterBootRefresh();
  if (rerender && S.refreshable && !document.querySelector('.modal-back') && !isTyping()) render();
}
function isTyping() { const a = document.activeElement; return a && /INPUT|TEXTAREA|SELECT/.test(a.tagName); }

/* ---------- offline queue ---------- */
function enqueue(op) {
  op.clientId = op.clientId || uid('C');
  op.queuedAt = new Date().toISOString();
  S.queue.push(op);
  store.set('queue', S.queue);
  applyLocal(op, false);
  saveBoot();
  updatePill();
  syncNow();
}

function gearArrays() {
  const arrs = [];
  if (S.boot && S.boot.myGear) arrs.push(S.boot.myGear);
  if (S.memberView && S.memberView.gear) arrs.push(S.memberView.gear);
  return arrs;
}

/** Apply a queued change to the local copy so the phone shows it before it uploads. */
function applyTeamInspect(op) {
  if (!S.team) return;
  op.lines.forEach(l => { const t = S.team.items.find(x => x.id === l.id); if (t && (!t.lastInspected || t.lastInspected <= op.completedAt)) Object.assign(t, { lastInspected: op.completedAt, lastResult: l.status, lastInspNote: l.note || '', lastInspBy: me().name, pendingInsp: true }); });
  store.set('team', S.team);
}
function applyLocal(op, replay) {
  if (op.kind === 'teamInspect') { if (!S.team) S.team = store.get('team'); applyTeamInspect(op); return; }
  if (!S.boot) return;
  if (op.kind === 'gear') {
    const g = op.gear;
    if (g.Parts) { try { JSON.parse(g.Parts).forEach(p => { if (p.brand) addToCatalog(p.brand, p.model, p.name); }); } catch (e) { /* */ } }
    if (g.Brand && !g.Parts) {
      const gearName = g.Name || (gearArrays().map(arr => arr.find(x => x.GearID === g.GearID)).find(Boolean) || {}).Name;
      addToCatalog(g.Brand, g.Model, gearName);
    }
    gearArrays().forEach(arr => {
      const ex = arr.find(x => x.GearID === g.GearID);
      if (ex) Object.assign(ex, g);
      else if (!replay || !arr.some(x => x.GearID === g.GearID)) {
        const owner = (g.MemberEmail || me().email);
        const isMine = arr === S.boot.myGear;
        if ((isMine && owner === me().email) || (!isMine && S.memberView && owner === S.memberView.email)) arr.push(Object.assign({ Active: 'Yes', Order: 500 }, g));
      }
    });
  } else if (op.kind === 'cylLog') {
    if (typeof applyCylLocal === 'function') applyCylLocal(op);
  } else if (op.kind === 'evaluation') {
    if (typeof applyEvalLocal === 'function') applyEvalLocal(op);
  } else if (op.kind === 'gearRemove') {
    gearArrays().forEach(arr => { const i = arr.findIndex(x => x.GearID === op.gearId); if (i >= 0) arr.splice(i, 1); });
  } else if (op.kind === 'inventory') {
    const problems = op.lines.filter(l => l.status !== 'Present').map(l => ({ kind: l.kind, refId: l.refId, name: l.name, compartment: l.compartment, status: l.status, note: l.note }));
    const rec = { id: op.clientId, at: op.completedAt, by: me().name, notes: op.notes, problems, pending: true };
    S.boot.lastChecks = S.boot.lastChecks || { bag: {}, rig: {} };
    S.boot.lastChecks.boat = S.boot.lastChecks.boat || {};
    if (op.type === 'Bag') {
      const prev = S.boot.lastChecks.bag[op.bagId];
      if (!prev || new Date(prev.at) <= new Date(op.completedAt)) S.boot.lastChecks.bag[op.bagId] = rec;
      (op.ropes || []).forEach(r => {
        if (r.damage === 'Yes') {
          const rope = st().ropes.find(x => x.RopeID === r.ropeId);
          if (rope) { rope.Status = 'Damaged - Review'; rope.DamageNotes = r.damageDesc + ' (found ' + fmtDate(op.completedAt) + ' by ' + me().name + ')'; }
        }
      });
    } else if (op.type === 'Boat') {
      const prev = S.boot.lastChecks.boat[op.vehicleId];
      if (!prev || new Date(prev.at) <= new Date(op.completedAt)) S.boot.lastChecks.boat[op.vehicleId] = rec;
    } else if (op.type === 'Full Rig') {
      const prev = S.boot.lastChecks.rig[op.vehicleId];
      if (!prev || new Date(prev.at) <= new Date(op.completedAt)) S.boot.lastChecks.rig[op.vehicleId] = rec;
    } else if (op.type === 'Personal') {
      gearArrays().forEach(arr => op.lines.forEach(l => {
        const g = arr.find(x => x.GearID === l.refId);
        if (g && (!g.LastChecked || new Date(g.LastChecked) <= new Date(op.completedAt))) {
          Object.assign(g, { LastStatus: l.status, LastNote: l.note, LastChecked: op.completedAt, LastCheckedBy: me().name, Issued: 'Yes' });
        }
      }));
    }
  }
}

async function syncNow() {
  if (S.syncing || !S.token || !apiConfigured()) return;
  if (!S.queue.length) {
    try { await refreshBoot(); } catch (e) { S.syncError = e.message; updatePill(); }
    return;
  }
  S.syncing = true; updatePill();
  try {
    const ops = S.queue.slice(0, 20);
    const r = await api('sync', { ops }, { timeout: 90000 });
    const done = new Set(r.results.map(x => x.clientId));
    const failed = r.results.filter(x => !x.ok);
    const alerts = r.results.filter(x => x.ok && x.result && x.result.alertSentTo && !/^FAILED/.test(x.result.alertSentTo));
    S.queue = S.queue.filter(o => !done.has(o.clientId));
    store.set('queue', S.queue);
    if (failed.length) {
      S.failed = S.failed.concat(failed.map(f => ({ error: f.error, at: new Date().toISOString(), op: ops.find(o => o.clientId === f.clientId) })));
      store.set('failed', S.failed);
      toast('A change could not be saved: ' + failed[0].error, 'bad');
    } else if (alerts.length) {
      toast('Uploaded. Alert email sent about the problems found.');
    }
    S.syncing = false;
    if (S.queue.length) return syncNow();
    await refreshBoot();
  } catch (e) {
    S.syncing = false;
    S.syncError = e.network ? '' : e.message;
    updatePill();
  }
}

function updatePill() {
  const p = $('#syncPill');
  if (!p) return;
  const n = S.queue.length;
  p.className = 'pill';
  if (!S.token) { p.textContent = navigator.onLine ? 'Online' : 'Offline'; if (!navigator.onLine) p.classList.add('off'); return; }
  if (S.syncing) p.textContent = 'Syncing…';
  else if (!navigator.onLine) { p.textContent = 'Offline' + (n ? ' · ' + n + ' waiting' : ''); p.classList.add('off'); }
  else if (S.syncError) { p.textContent = 'Sync problem'; p.classList.add('err'); }
  else if (n) { p.textContent = n + ' waiting'; p.classList.add('off'); }
  else p.textContent = 'Synced';
}

/* ---------- UI primitives ---------- */
let toastTimer;
function toast(msg, kind) {
  const t = $('#toast');
  t.textContent = msg; t.className = 'show' + (kind ? ' ' + kind : '');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.className = ''; }, kind === 'bad' ? 5000 : 2800);
}

function setPage(title, html, opts = {}) {
  if (S.cleanup) { try { S.cleanup(); } catch (e) { /* ignore */ } S.cleanup = null; }
  $('#pageTitle').textContent = title;
  const back = $('#backBtn');
  back.hidden = !opts.back;
  back.onclick = () => { if (opts.back) location.hash = opts.back; };
  S.refreshable = !!opts.refreshable;
  $('#main').innerHTML = html + (opts.noVersion ? '' : '<div class="ver noprint">Version ' + APP_BUILD + '</div>');
  document.body.classList.toggle('has-submitbar', !!$('#main .submitbar'));
  if (!opts.keepScroll) window.scrollTo(0, 0);
}

function onClick(sel, fn, root = document) { $$(sel, root).forEach(el => el.addEventListener('click', e => fn(e, el))); }

function closeModal() { $('#modalRoot').innerHTML = ''; }

/**
 * Generic form in a bottom sheet. fields: [{name,label,type,options,required,placeholder,help,rows,min,step}]
 * Resolves with the values, {_action:x} for extra buttons, or null on cancel.
 */
function formModal({ title, fields = [], values = {}, submit = 'Save', actions = [], intro = '', onOpen }) {
  return new Promise(resolve => {
    const fieldHtml = fields.map(f => {
      const v = values[f.name] !== undefined ? values[f.name] : (f.value !== undefined ? f.value : '');
      const id = 'fm_' + f.name;
      let input;
      if (f.type === 'select') {
        const opts = (f.options || []).map(o => Array.isArray(o) ? o : [o, o]);
        if (v !== '' && !opts.some(o => String(o[0]) === String(v))) opts.push([v, v]);
        input = '<select id="' + id + '" name="' + f.name + '">' + opts.map(o => '<option value="' + esc(o[0]) + '"' + (String(o[0]) === String(v) ? ' selected' : '') + '>' + esc(o[1]) + '</option>').join('') + '</select>';
      } else if (f.type === 'textarea') {
        input = '<textarea id="' + id + '" name="' + f.name + '" rows="' + (f.rows || 3) + '" placeholder="' + esc(f.placeholder || '') + '">' + esc(v) + '</textarea>';
      } else if (f.type === 'checkbox') {
        return '<label class="f row"><input type="checkbox" id="' + id + '" name="' + f.name + '"' + (v ? ' checked' : '') + ' style="width:22px;height:22px"> <b>' + esc(f.label) + '</b></label>';
      } else if (f.type === 'html') {
        return f.html;
      } else {
        input = '<input id="' + id + '" name="' + f.name + '" type="' + (f.type || 'text') + '" value="' + esc(v) + '" placeholder="' + esc(f.placeholder || '') + '"' +
          (f.min !== undefined ? ' min="' + f.min + '"' : '') + (f.step ? ' step="' + f.step + '"' : '') + (f.autocomplete ? ' autocomplete="' + f.autocomplete + '"' : '') + (f.inputmode ? ' inputmode="' + f.inputmode + '"' : '') + '>';
      }
      return '<label class="f"><span>' + esc(f.label) + (f.required ? ' *' : '') + '</span>' + input + (f.help ? '<div class="help">' + f.help + '</div>' : '') + '</label>';
    }).join('');
    $('#modalRoot').innerHTML = '<div class="modal-back"><form class="modal" novalidate><h3>' + esc(title) + '</h3>' + (intro ? '<div class="small muted" style="margin-bottom:12px">' + intro + '</div>' : '') +
      '<div class="err-msg" hidden></div>' + fieldHtml +
      '<div class="btns">' + (submit ? '<button class="btn primary" type="submit">' + esc(submit) + '</button>' : '') + '<button class="btn" type="button" data-cancel>' + (submit ? 'Cancel' : 'Close') + '</button></div>' +
      (actions.length ? '<div class="btns" style="margin-top:10px">' + actions.map(a => '<button type="button" class="btn ' + (a.danger ? 'danger' : '') + '" data-act="' + esc(a.value) + '">' + esc(a.label) + '</button>').join('') + '</div>' : '') +
      '</form></div>';
    const form = $('#modalRoot form');
    const done = v => { closeModal(); resolve(v); };
    form.querySelector('[data-cancel]').onclick = () => done(null);
    $('#modalRoot .modal-back').addEventListener('click', e => { if (e.target.classList.contains('modal-back')) done(null); });
    $$('[data-act]', form).forEach(b => b.onclick = () => done({ _action: b.dataset.act }));
    form.onsubmit = e => {
      e.preventDefault();
      const out = {};
      for (const f of fields) {
        if (f.type === 'html') continue;
        const el = form.querySelector("[name=\"" + f.name + "\"]");
        out[f.name] = f.type === 'checkbox' ? el.checked : el.value.trim();
        if (f.required && !out[f.name]) {
          const m = $('.err-msg', form); m.hidden = false; m.textContent = f.label + ' is required.'; el.focus(); return;
        }
      }
      done(out);
    };
    if (onOpen) onOpen(form);
    const first = form.querySelector('input:not([type=checkbox]),textarea,select');
    if (first && !('ontouchstart' in window)) first.focus();
  });
}

function confirmBox(msg, ok = 'OK', danger = false) {
  return new Promise(resolve => {
    $('#modalRoot').innerHTML = '<div class="modal-back"><div class="modal"><p style="margin:0 0 14px">' + msg + '</p><div class="btns"><button class="btn ' + (danger ? 'solid-danger' : 'primary') + '" data-ok>' + esc(ok) + '</button><button class="btn" data-no>Cancel</button></div></div></div>';
    $('#modalRoot [data-ok]').onclick = () => { closeModal(); resolve(true); };
    $('#modalRoot [data-no]').onclick = () => { closeModal(); resolve(false); };
  });
}

/** Missing / Damaged picker with a note. Resolves {status, note} or null. */
function statusModal(name, cur = {}, labels = {}, preset = null) {
  labels = labels || {}; cur = cur || {};
  return new Promise(resolve => {
    let status = cur.status && cur.status !== 'Present' ? cur.status : (preset && preset.status) || 'Missing';
    $('#modalRoot').innerHTML = '<div class="modal-back"><div class="modal"><h3>' + esc(name) + '</h3>' +
      '<div class="seg" style="margin-bottom:12px"><button type="button" data-s="Present" class="good">' + esc(labels.Present || 'Present') + '</button><button type="button" data-s="Missing" class="bad">Missing</button><button type="button" data-s="Damaged" class="warn">Damaged</button></div>' +
      '<label class="f"><span>Note (what is wrong, where it is)</span><textarea rows="3" id="stNote">' + esc(cur.note || (!cur.status && preset && preset.note) || '') + '</textarea>' + (!cur.status && preset && preset.note ? '<div class="help">Filled in from the last check — edit if it changed.</div>' : '') + '</label>' +
      '<div class="btns"><button class="btn primary" data-ok>Save</button><button class="btn" data-no>Cancel</button></div>' +
      (cur.status ? '<div class="btns" style="margin-top:10px"><button class="btn" data-clear>Clear (not checked)</button></div>' : '') + '</div></div>';
    const paint = () => $$('#modalRoot [data-s]').forEach(b => b.classList.toggle('on', b.dataset.s === status));
    $$('#modalRoot [data-s]').forEach(b => b.onclick = () => { status = b.dataset.s; paint(); });
    paint();
    $('#modalRoot [data-ok]').onclick = () => { const note = $('#stNote').value.trim(); closeModal(); resolve({ status, note }); };
    $('#modalRoot [data-no]').onclick = () => { closeModal(); resolve(null); };
    const c = $('#modalRoot [data-clear]'); if (c) c.onclick = () => { closeModal(); resolve({ clear: true }); };
  });
}

function chip(status, personal) {
  if (status === 'Present') return '<span class="chip good">' + (personal ? 'Good' : 'Present') + '</span>';
  if (status === 'Good') return '<span class="chip good">Good</span>';
  if (status === 'Missing') return '<span class="chip bad">Missing</span>';
  if (status === 'Damaged') return '<span class="chip warn">Damaged</span>';
  if (status === 'Needs attention') return '<span class="chip warn">Needs attention</span>';
  if (status === 'Deficient') return '<span class="chip bad">Deficient</span>';
  if (status === 'Damaged - Review') return '<span class="chip warn">Damaged – Review</span>';
  return '<span class="chip">' + esc(status || 'Not checked') + '</span>';
}

/* ---------- drafts (an unfinished check survives leaving the page) ---------- */
function draft(key) { return S.drafts[key] || (S.drafts[key] = { lines: {}, ropes: {}, notes: '', started: new Date().toISOString() }); }
function saveDrafts() { store.set('drafts', S.drafts); }
function dropDraft(key) { delete S.drafts[key]; saveDrafts(); }

/* ---------- routing ---------- */
const ROUTES = [];
function route(re, fn, pub) { ROUTES.push({ re, fn, pub }); }

function parseHash() {
  const h = location.hash.replace(/^#\/?/, '');
  const i = h.indexOf('?');
  const path = i >= 0 ? h.slice(0, i) : h;
  const q = {}; new URLSearchParams(i >= 0 ? h.slice(i + 1) : '').forEach((v, k) => { q[k] = v; });
  return { path: decodeURIComponent(path), q };
}

async function render() {
  closeModal();
  const { path, q } = parseHash();
  for (const r of ROUTES) {
    const m = path.match(r.re);
    if (!m) continue;
    if (!r.pub && !S.token) { if (path.indexOf('scan/') === 0) store.set('afterLogin', '#/' + path); return viewLogin(); }
    if (!r.pub && !S.boot) {
      setPage('Loading', '<div class="loading">Getting your gear lists…</div>');
      try { await refreshBoot(false); } catch (e) { return setPage('Can’t load', '<div class="err-msg">' + esc(e.message) + '</div><button class="btn block" onclick="render()">Try again</button> <p class="center"><a href="#/help">Connection help</a></p>'); }
    }
    if (!r.pub && me().mustChange && path !== 'account') { location.hash = '#/account?force=1'; return; }
    try { await r.fn(...m.slice(1).map(x => x && decodeURIComponent(x)), q); } catch (e) { console.error(e); setPage('Error', '<div class="err-msg">' + esc(e.message) + '</div><a class="btn block" href="#/">Home</a>'); }
    return;
  }
  location.hash = '#/';
}

/* =====================================================================
 *  Sign in / account
 * ===================================================================== */
/** Return / Enter / Go in a text field: jump to the next empty field, or submit when everything is filled in.
 *  Done explicitly because phone keyboards and password autofill don't always trigger the browser's own submit. */
function submitOnEnter(form) {
  form.addEventListener('keydown', e => {
    if (e.key !== 'Enter' || e.isComposing || !e.target.matches('input:not([type=checkbox]):not([type=file])')) return;
    const combo = e.target.closest('.combo');
    if (combo && !combo.querySelector('.combo-list').hidden) return; // picking from a list
    e.preventDefault();
    const fields = $$('input:not([type=hidden]):not([type=checkbox]):not([disabled]):not([readonly])', form).filter(el => el.offsetParent !== null);
    const next = fields.slice(fields.indexOf(e.target) + 1).find(el => !el.value);
    if (next) next.focus();
    else if (form.requestSubmit) form.requestSubmit(); else form.querySelector('[type=submit]').click();
  });
}

function authShell(title, body, foot) {
  setPage(title, '<div class="auth"><div class="logo">🤿</div><h2>' + esc(settings().appName) + '</h2>' + body +
    '<p class="center">' + foot + '</p><p class="center small"><a href="#/help">Connection help</a> · <a href="#/share">Install on phone</a></p></div>');
}

async function finishSignIn(r) {
  S.token = r.token; store.set('token', S.token);
  await refreshBoot(false);
  const after = store.get('afterLogin', ''); store.del('afterLogin');
  const target = r.mustChange ? '#/account?force=1' : (after || '#/');
  if (location.hash !== target) location.hash = target; else render();
}

function busy(form, on, label) {
  const btn = $('button[type=submit]', form);
  btn.disabled = on; btn.textContent = on ? 'Please wait…' : label;
}
function showErr(form, msg) { const m = $('.err-msg', form); m.hidden = !msg; m.innerHTML = msg || ''; }

function viewLogin(mode) {
  if (mode === 'signup') return viewSignup();
  const pre = store.get('loginEmail', '');
  authShell('Sign in', '<form class="card" id="authForm" action="#" novalidate><div class="err-msg" hidden></div>' +
    '<label class="f"><span>Email</span><input name="email" type="email" autocomplete="username" inputmode="email" autocapitalize="off" enterkeyhint="next" value="' + esc(pre) + '"></label>' +
    '<label class="f"><span>Password</span><input name="password" type="password" autocomplete="current-password" enterkeyhint="go"></label>' +
    '<button class="btn primary block" type="submit">Sign in</button></form>', '<a href="#/signup">Create an account</a>');
  const f = $('#authForm');
  submitOnEnter(f);
  f.onsubmit = async e => {
    e.preventDefault();
    const d = Object.fromEntries(new FormData(f).entries());
    if (!d.email.trim() || !d.password) { showErr(f, 'Enter your email and password.'); return; }
    showErr(f, ''); busy(f, true);
    try { store.set('loginEmail', d.email.trim()); await finishSignIn(await api('login', d)); }
    catch (err) {
      showErr(f, esc(err.message) + (err.code === 'NOT_SIGNED_UP' ? '<div style="margin-top:8px"><a class="btn small primary" href="#/signup">Create your account</a></div>' : ''));
      busy(f, false, 'Sign in');
    }
  };
}

/** Create an account in two steps: (1) email + security code, (2) check name, choose password. */
function viewSignup() {
  let email = store.get('loginEmail', ''), code = '';
  const step1 = () => {
    authShell('Create an account', '<form class="card" id="authForm" action="#" novalidate><div class="err-msg" hidden></div>' +
      '<label class="f"><span>Email (use your agency email)</span><input name="email" type="email" autocomplete="username" inputmode="email" autocapitalize="off" enterkeyhint="next" value="' + esc(email) + '"></label>' +
      '<label class="f"><span>Security code</span><input name="code" type="text" autocapitalize="characters" autocomplete="off" enterkeyhint="go" value="' + esc(code) + '"><div class="help">Ask a team admin for the code.</div></label>' +
      '<button class="btn primary block" type="submit">Continue</button></form>', '<a href="#/login">I already have an account</a>');
    const f = $('#authForm');
    submitOnEnter(f);
    f.onsubmit = async e => {
      e.preventDefault();
      email = f.elements.email.value.trim(); code = f.elements.code.value.trim();
      if (!email || !code) { showErr(f, 'Enter your email and the security code.'); return; }
      showErr(f, ''); busy(f, true);
      try { step2(await api('signupCheck', { email, code })); }
      catch (err) { showErr(f, esc(err.message)); busy(f, false, 'Continue'); }
    };
  };
  const step2 = info => {
    authShell('Create an account', '<form class="card" id="authForm" action="#" novalidate><div class="err-msg" hidden></div>' +
      (info.invited ? '<div class="ok-msg">You’re on the team list. <b>Check the spelling of your name</b> and fix it if needed — it’s used on your gear records.</div>'
        : '<div class="ok-msg">Enter your name exactly as it should appear on your gear records.</div>') +
      '<div class="kv small" style="margin-bottom:12px"><span class="muted">Email</span><b style="word-break:break-all">' + esc(email.toLowerCase()) + '</b></div>' +
      '<div class="row"><label class="f grow"><span>First name</span><input name="first" type="text" autocomplete="given-name" enterkeyhint="next" value="' + esc(info.first || '') + '"></label>' +
      '<label class="f grow"><span>Last name</span><input name="last" type="text" autocomplete="family-name" enterkeyhint="next" value="' + esc(info.last || '') + '"></label></div>' +
      '<label class="f"><span>Choose a password (6+ characters)</span><input name="password" type="password" autocomplete="new-password" enterkeyhint="next"></label>' +
      '<label class="f"><span>Type the password again</span><input name="password2" type="password" autocomplete="new-password" enterkeyhint="go"></label>' +
      '<button class="btn primary block" type="submit">Create account</button></form>', '<button class="linkbtn" id="backStep">‹ Wrong email? Go back</button>');
    $('#backStep').onclick = step1;
    const f = $('#authForm');
    submitOnEnter(f);
    const pw = f.elements.password; if (info.invited) pw.focus(); else f.elements.first.focus();
    f.onsubmit = async e => {
      e.preventDefault();
      const d = { email, code, first: f.elements.first.value.trim(), last: f.elements.last.value.trim(), password: f.elements.password.value };
      if (!d.first || !d.last) { showErr(f, 'Enter your first and last name.'); return; }
      if (d.password.length < 6) { showErr(f, 'Password must be at least 6 characters.'); return; }
      if (d.password !== f.elements.password2.value) { showErr(f, 'The two passwords don’t match.'); f.elements.password2.focus(); return; }
      showErr(f, ''); busy(f, true);
      try { store.set('loginEmail', email); await finishSignIn(await api('signup', d)); }
      catch (err) { showErr(f, esc(err.message)); busy(f, false, 'Create account'); }
    };
  };
  step1();
}
route(/^login$/, () => S.token ? (location.hash = '#/') : viewLogin(), true);
route(/^signup$/, () => S.token ? (location.hash = '#/') : viewLogin('signup'), true);

function signOutLocal(expired) {
  S.token = ''; store.del('token');
  if (expired) toast('Please sign in again.', 'bad');
  if (!S.queue.length) { S.boot = null; store.del('boot'); }
  setTimeout(render, 0);
}

route(/^account$/, (q) => {
  const u = me();
  const force = q && q.force;
  setPage('My account', (force ? '<div class="ok-msg">An admin gave you a temporary password. Choose your own password to continue.</div>' : '') +
    '<div class="card"><dl class="kv"><dt>Name</dt><dd>' + esc(u.name) + '</dd><dt>Email</dt><dd>' + esc(u.email) + '</dd><dt>Access</dt><dd>' + (u.isAdmin ? (u.isLead ? 'Lead (admin)' : 'Admin') : 'Member') + '</dd>' +
    '<dt>Last synced</dt><dd>' + (S.lastSync ? fmtDT(S.lastSync) : 'Never') + '</dd><dt>Waiting to upload</dt><dd>' + S.queue.length + '</dd></dl></div>' +
    '<form class="card" id="pwForm"><h2>Change password</h2><div class="err-msg" hidden></div>' +
    (force ? '' : '<label class="f"><span>Current password</span><input name="oldPassword" type="password" autocomplete="current-password"></label>') +
    '<label class="f"><span>New password</span><input name="newPassword" type="password" autocomplete="new-password"></label><button class="btn primary block">Change password</button></form>' +
    (S.failed.length ? '<div class="card"><h2>Changes that could not be saved</h2>' + S.failed.map(f => '<div class="small" style="margin-bottom:6px">' + esc(fmtDT(f.at)) + ' — ' + esc(f.error) + '</div>').join('') + '<button class="btn small" id="clrFailed">Clear list</button></div>' : '') +
    '<div class="btns"><a class="btn" href="#/offline">Offline status</a><a class="btn" href="#/help">Connection help</a><button class="btn danger" id="signOut">Sign out</button></div>', { back: force ? '' : '#/' });
  submitOnEnter($('#pwForm'));
  $('#pwForm').onsubmit = async e => {
    e.preventDefault();
    const d = Object.fromEntries(new FormData(e.target).entries());
    const m = $('.err-msg', e.target); m.hidden = true;
    try {
      await api('changePassword', d);
      toast('Password changed.');
      if (S.boot) { S.boot.user.mustChange = false; saveBoot(); }
      location.hash = '#/';
    } catch (err) { m.hidden = false; m.textContent = err.message; }
  };
  const cf = $('#clrFailed'); if (cf) cf.onclick = () => { S.failed = []; store.set('failed', []); render(); };
  $('#signOut').onclick = async () => {
    if (S.queue.length && !(await confirmBox(plural(S.queue.length, 'change') + ' have not uploaded yet. They will stay on this phone and upload after the next sign-in. Sign out anyway?', 'Sign out', true))) return;
    try { await api('logout'); } catch (e) { /* offline is fine */ }
    signOutLocal(false);
    location.hash = '#/login';
  };
});

/* =====================================================================
 *  Home
 * ===================================================================== */
route(/^$/, () => {
  const u = me();
  const gear = (S.boot.myGear || []).filter(g => !notIssuedG(g));
  const probs = gear.filter(g => g.LastStatus === 'Missing' || g.LastStatus === 'Damaged').length;
  const never = gear.filter(g => !g.LastStatus).length;
  const need = gear.filter(g => missingReq(g).length).length;
  const apN = (S.boot.toAgree || []).length, yNow = String(new Date().getFullYear());
  const backN = (S.boot.evalsGiven || []).filter(e => e.status === 'Returned').length;
  setPage('Hi ' + (u.first || ''), (apN ? '<a class="apbanner" href="#/evals">📝 <b>' + apN + ' evaluation' + (apN === 1 ? '' : 's') + '</b> waiting for you to agree<span>›</span></a>' : '') +
    (backN ? '<a class="apbanner bad" href="#/evals?tab=give">↩ <b>' + backN + ' evaluation' + (backN === 1 ? '' : 's') + '</b> disagreed — review and resend<span>›</span></a>' : '') +
    '<a class="dlbanner" href="#/offline" data-dlstatus></a><div class="tiles">' +
    '<a class="tile primary" href="#/personal"><span class="ico">🤿</span><b>My personal gear</b><span class="sub">' + plural(gear.length, 'item') + (probs ? ' · ' + probs + ' need attention' : need ? ' · ' + need + ' need details' : never ? ' · ' + never + ' not checked yet' : '') + '</span></a>' +
    '<a class="tile primary" href="#/group"><span class="ico">🚒</span><b>Group gear</b><span class="sub">Vehicles, bags, ropes &amp; equipment</span></a>' +
    (function () {
      const ap = (S.boot.toAgree || []).length, forms = S.boot.evalForms || [], y = String(new Date().getFullYear());
      const done = forms.filter(f => (S.boot.myEvals || []).some(e => e.formId === f.id && e.year === y && e.status === 'Approved')).length;
      return '<a class="tile' + (ap ? ' primary' : '') + '" href="#/evals"><span class="ico">✅</span><b>Skills evaluations</b><span class="sub">' +
        (ap ? '<b>' + ap + ' to agree</b> · ' : '') + done + ' of ' + forms.length + ' required done in ' + y + '</span></a>';
    })() +
    (function () {
      const cs = (S.boot.cylinders || []).map(c => typeof cylRecalc === 'function' ? cylRecalc(c) : c);
      const bad = cs.filter(c => typeof cylState === 'function' && ['fail', 'condemned', 'overdue'].includes(cylState(c))).length;
      const soon = cs.filter(c => typeof cylState === 'function' && cylState(c) === 'soon').length;
      return '<a class="tile" href="#/cyl' + (bad || soon ? '?f=' + (bad && cs.some(c => ['fail', 'condemned'].includes(cylState(c))) ? 'fail' : 'due') : '') + '"><span class="ico">🫧</span><b>Scuba cylinders</b><span class="sub">' + plural(cs.length, 'cylinder') +
        (bad ? ' · <b style="color:var(--bad)">' + bad + ' overdue/failed</b>' : '') + (soon ? ' · ' + soon + ' due soon' : '') + '</span></a>';
    })() +
    '<a class="tile" href="#/docs"><span class="ico">📄</span><b>Documents</b><span class="sub">' + plural((S.boot.documents || []).length, 'PDF') + ' · SOPs, manuals</span></a>' +
    '<a class="tile" href="#/offline" id="offTile"><span class="ico">📥</span><b>Offline status</b><span class="sub" data-dlstatus></span></a>' +
    '<a class="tile wide" href="#/scan"><span class="ico">▦</span><div><b>Scan a bag or rope label</b><div class="sub muted small">Opens that bag’s inventory</div></div></a>' +
    (!u.isAdmin && typeof isEquipLead === 'function' && isEquipLead() ? '<a class="tile" href="#/admin"><span class="ico">🧰</span><b>Manage group gear</b><span class="sub">Vehicles, bags, equipment, ropes</span></a>' : '') +
    (u.isAdmin ? '<a class="tile" href="#/team"><span class="ico">🎽</span><b>Team gear</b><span class="sub">' + (() => {
      const tm = S.team || store.get('team'); if (!tm) return 'Spare gear by agency · issue &amp; returns';
      const y = String(new Date().getFullYear()), due = tm.items.filter(t => t.status === 'In stock' && String(t.lastInspected || '').slice(0, 4) !== y).length;
      return due ? '<b>' + due + ' due</b> for annual inspection' : 'Annual inspections done for ' + y;
    })() + '</span></a>' + (((S.boot && S.boot.gearTypes) || []).some(t => Number(t.ServiceMonths) > 0) ? '<a class="tile" href="#/service"><span class="ico">🔧</span><b>' + esc(svcTitle()) + '</b><span class="sub">Log services, see what’s due</span></a>' : '') + '<a class="tile" href="#/admin"><span class="ico">⚙️</span><b>Admin</b><span class="sub">Gear lists, members, settings</span></a><a class="tile" href="#/reports"><span class="ico">📋</span><b>Reports</b><span class="sub">Needs attention, history, PDFs</span></a>' : '') +
    '<a class="tile" href="#/share"><span class="ico">📲</span><b>Share app</b><span class="sub">QR code &amp; install steps</span></a>' +
    '<a class="tile" href="#/account"><span class="ico">👤</span><b>My account</b><span class="sub">' + esc(u.email) + '</span></a>' +
    '</div>', { refreshable: true });
  if (typeof paintDl === 'function') paintDl();
});

/* =====================================================================
 *  Personal gear
 * ===================================================================== */
async function memberContext(q) {
  const m = q && q.m ? q.m.toLowerCase() : '';
  if (!m || m === me().email) return { email: me().email, name: me().name, gear: S.boot.myGear || [], unassigned: S.boot.unassigned || [], self: true, qs: '' };
  if (!isAdmin()) throw new Error('Only admins can open another member’s gear.');
  if (!S.memberView || S.memberView.email !== m || q.reload) {
    setPage('Loading', '<div class="loading">Loading member gear…</div>');
    const r = await api('memberGear', { email: m });
    S.memberView = { email: m, name: r.member.name, gear: r.gear, unassigned: r.unassigned || [] };
    S.queue.forEach(op => applyLocal(op, true));
  }
  return { email: m, name: S.memberView.name, gear: S.memberView.gear, unassigned: S.memberView.unassigned || [], self: false, qs: '?m=' + encodeURIComponent(m) };
}

function specStats(all) {
  const gear = all.filter(g => !notIssuedG(g));
  const bad = gear.filter(g => g.LastStatus === 'Missing' || g.LastStatus === 'Damaged').length;
  const never = gear.filter(g => !g.LastStatus).length;
  const dates = gear.map(g => g.LastChecked).filter(Boolean).sort();
  const need = gear.filter(g => missingReq(g).length).length;
  return { bad, never, need, ni: all.length - gear.length, issued: gear.length, oldest: never ? '' : dates[0], latest: dates[dates.length - 1] };
}

route(/^personal$/, async (q) => {
  const ctx = await memberContext(q);
  const specs = (S.boot.specialties || []).filter(sp => !ctx.unassigned.includes(sp.SpecialtyID));
  const html = (ctx.self ? '' : '<div class="ok-msg">Viewing <b>' + esc(ctx.name) + '</b>’s personal gear as an admin.' + (ctx.unassigned.length ? ' Not assigned: ' + esc((S.boot.specialties || []).filter(sp => ctx.unassigned.includes(sp.SpecialtyID)).map(sp => sp.Name).join(', ')) + '.' : '') + '</div>') +
    '<div class="list">' + specs.map(s => {
      const g = ctx.gear.filter(x => x.SpecialtyID === s.SpecialtyID);
      const ss = specStats(g);
      return '<a class="li" href="#/spec/' + s.SpecialtyID + ctx.qs + '"><div class="grow"><div class="t">' + esc(s.Name) + '</div><div class="s">' + plural(ss.issued, 'item') +
        (ss.ni ? ' · ' + ss.ni + ' not issued' : '') + (ss.latest ? ' · last checked ' + fmtDate(ss.latest) : '') + '</div></div>' +
        (g.length && !ss.issued ? '<span class="chip">Not issued</span>' : ss.bad ? '<span class="chip bad">' + ss.bad + ' problem' + (ss.bad > 1 ? 's' : '') + '</span>' : ss.need ? '<span class="chip warn">' + ss.need + ' need details</span>' : ss.never ? '<span class="chip">' + ss.never + ' not checked</span>' : g.length ? '<span class="chip good">All good</span>' : '') +
        '<span class="chev">›</span></a>';
    }).join('') + (specs.length ? '' : '<div class="empty">No gear categories assigned yet. An admin can assign them in Reports → Inventory completion.</div>') + '</div>' +
    '<p class="small muted">Open a category, then tap an item to record its size, serial number, issue date and owner, and to inspect it.</p>';
  setPage(ctx.self ? 'My personal gear' : ctx.name, html, { back: ctx.self ? '#/' : '#/admin/users', refreshable: ctx.self });
});

/* ---------- required details (set per item by admins) ---------- */
const REQ_FIELDS = ['Brand', 'Model', 'Size', 'Serial', 'IssueDate', 'Owner'];
const REQ_LABEL = { Brand: 'Brand', Model: 'Item', Size: 'Size', Serial: 'Serial number', IssueDate: 'Issue date', Owner: 'Owner' };
function normReq(v) {
  const raw = String(v === undefined || v === null ? '' : v).trim();
  if (!raw) return ['Brand'];
  if (/^none$/i.test(raw)) return [];
  const list = raw.split(',').map(x => x.trim());
  if (list.includes('Model') && !list.includes('Brand')) list.push('Brand');
  return REQ_FIELDS.filter(f => list.includes(f));
}
function reqFor(g) {
  const t = g.TypeID && (S.boot.gearTypes || []).find(x => x.TypeID === g.TypeID);
  return normReq(t ? t.Required : '');
}
const notIssuedG = g => String(g.Issued) === 'No';
/* ---------- parts of a combined item (e.g. Regs = 1st Stage + OCTO) ---------- */
const partNames = typeId => { const t = ((S.boot && S.boot.gearTypes) || []).find(x => x.TypeID === typeId); return t ? String(t.Parts || '').split(/\s*,\s*/).filter(Boolean) : []; };
function readParts(names, v) {
  let a = []; if (Array.isArray(v)) a = v; else { try { a = JSON.parse(v || '[]'); } catch (e) { a = []; } }
  return names.map(n => { const p = (Array.isArray(a) ? a : []).find(x => x && lcs(x.name) === lcs(n)) || {}; return { name: n, brand: p.brand || '', model: p.model || '', serial: p.serial || '' }; });
}
const gearParts = g => readParts(partNames(g.TypeID), g.Parts);
const partsFilled = parts => parts.some(p => p.brand || p.model || p.serial);
function partsSummary(parts) {
  const brands = []; parts.forEach(p => { if (p.brand && !brands.map(lcs).includes(lcs(p.brand))) brands.push(p.brand); });
  const lab = k => parts.filter(p => p[k]).map(p => p.name + ' ' + p[k]).join(' / ');
  return { Brand: brands.join(' / '), Model: lab('model'), Serial: lab('serial') };
}
const partsLine = p => [p.brand, p.model, p.serial && 'SN ' + p.serial].filter(Boolean).join(' ');
const missingReq = g => {
  if (notIssuedG(g)) return [];
  const parts = gearParts(g);
  if (!parts.length) return reqFor(g).filter(f => !String(g[f] || '').trim());
  const key = { Brand: 'brand', Model: 'model', Serial: 'serial' };
  return reqFor(g).filter(f => key[f] ? parts.some(p => !p[key[f]]) : !String(g[f] || '').trim());
};
const needsText = miss => 'Needs: ' + miss.map(f => REQ_LABEL[f]).join(', ');

function gearSub(g) {
  const parts = gearParts(g);
  if (parts.length && partsFilled(parts)) return [parts.filter(p => partsLine(p)).map(p => p.name + ': ' + partsLine(p)).join(' · '), g.Owner, g.IssueDate && 'Issued ' + fmtDate(g.IssueDate)].filter(Boolean).map(esc).join(' · ');
  return [[g.Brand, g.Model].filter(Boolean).join(' '), g.Size && 'Size ' + g.Size, g.Serial && 'SN ' + g.Serial, g.Owner, g.IssueDate && 'Issued ' + fmtDate(g.IssueDate)].filter(Boolean).map(esc).join(' · ');
}

/* ---------- brands & items (shared list, type-to-filter) ---------- */
const catalog = () => (S.boot && S.boot.catalog) || [];
const lcs = v => String(v || '').trim().toLowerCase();
function brandList() {
  const seen = new Map();
  catalog().forEach(c => { if (c.brand && !seen.has(lcs(c.brand))) seen.set(lcs(c.brand), c.brand); });
  return Array.from(seen.values()).sort((a, b) => a.localeCompare(b));
}
/** Items for a brand, limited to this kind of gear (items an admin listed without a gear type show for every kind). */
function itemList(brand, gearName) {
  const b = lcs(brand); if (!b) return [];
  const names = (Array.isArray(gearName) ? gearName : [gearName]).map(lcs);
  const rows = catalog().filter(c => lcs(c.brand) === b && c.item && (!c.gearType || names.includes(lcs(c.gearType))));
  return Array.from(new Set(rows.map(c => c.item))).sort((a, b2) => a.localeCompare(b2));
}
function addToCatalog(brand, item, gearType) {
  if (!S.boot || !brand) return;
  S.boot.catalog = S.boot.catalog || [];
  const ex = S.boot.catalog.find(c => lcs(c.brand) === lcs(brand));
  if (!ex) S.boot.catalog.push({ brand, item: '', gearType: '' });
  if (item && !S.boot.catalog.some(c => lcs(c.brand) === lcs(brand) && lcs(c.item) === lcs(item) && (!c.gearType || lcs(c.gearType) === lcs(gearType)))) S.boot.catalog.push({ brand: ex ? ex.brand : brand, item, gearType: gearType || '' });
}

function comboHtml(name, value, label, placeholder, required) {
  return '<label class="f"><span>' + esc(label) + (required ? ' *' : '') + '</span><div class="combo"><input name="' + name + '" type="text" autocomplete="off" autocapitalize="words" spellcheck="false" role="combobox" aria-autocomplete="list" value="' + esc(value) + '" placeholder="' + esc(placeholder) + '">' +
    '<button type="button" class="combo-x" tabindex="-1" aria-label="Clear">×</button><div class="combo-list" role="listbox" hidden></div></div></label>';
}

/** Turns an input into a type-to-filter list. opts: {options(), noun, empty, onPick(v), onType()} */
function wireCombo(input, opts) {
  const list = input.parentElement.querySelector('.combo-list');
  let shown = [], active = -1;
  const hi = (o, t) => { const i = t ? o.toLowerCase().indexOf(t) : -1; return i < 0 ? esc(o) : esc(o.slice(0, i)) + '<b>' + esc(o.slice(i, i + t.length)) + '</b>' + esc(o.slice(i + t.length)); };
  const draw = () => {
    if (input.disabled) return;
    const raw = input.value.trim(), t = raw.toLowerCase();
    const all = opts.options();
    shown = all.filter(o => !t || o.toLowerCase().includes(t))
      .sort((a, b) => (b.toLowerCase().startsWith(t) - a.toLowerCase().startsWith(t)) || a.localeCompare(b)).slice(0, 60);
    const exact = all.some(o => o.toLowerCase() === t);
    let html = shown.map((o, i) => '<div class="combo-opt' + (i === active ? ' on' : '') + '" data-i="' + i + '" role="option">' + hi(o, t) + '</div>').join('');
    if (raw && !exact) html += '<div class="combo-opt combo-add' + (active === shown.length ? ' on' : '') + '" data-add="1">+ Add “' + esc(raw) + '” as a new ' + esc(opts.noun) + '</div>';
    if (!html) html = '<div class="combo-empty">' + esc(opts.empty || 'Start typing') + '</div>';
    list.innerHTML = html; list.hidden = false;
  };
  const close = () => { list.hidden = true; active = -1; };
  const pick = (v, isNew) => {
    input.value = v; input.dataset.confirmed = isNew ? lcs(v) : ''; close();
    if (opts.onPick) opts.onPick(v, isNew);
  };
  input.addEventListener('focus', () => { active = -1; draw(); });
  input.addEventListener('input', () => { active = -1; input.dataset.confirmed = ''; draw(); if (opts.onType) opts.onType(input.value); });
  input.addEventListener('blur', () => setTimeout(close, 180));
  input.addEventListener('keydown', e => {
    if (list.hidden) return;
    const n = shown.length + (list.querySelector('.combo-add') ? 1 : 0);
    if (e.key === 'ArrowDown') { active = Math.min(active + 1, n - 1); draw(); e.preventDefault(); }
    else if (e.key === 'ArrowUp') { active = Math.max(active - 1, 0); draw(); e.preventDefault(); }
    else if (e.key === 'Enter' && active >= 0) { e.preventDefault(); active < shown.length ? pick(shown[active]) : pick(input.value.trim(), true); }
    else if (e.key === 'Escape') close();
  });
  list.addEventListener('mousedown', e => e.preventDefault());
  list.addEventListener('click', e => {
    const o = e.target.closest('.combo-opt'); if (!o) return;
    if (o.dataset.add) pick(input.value.trim(), true); else pick(shown[+o.dataset.i]);
  });
  input.parentElement.querySelector('.combo-x').onclick = () => { input.value = ''; input.dataset.confirmed = ''; if (opts.onPick) opts.onPick(''); input.focus(); };
  return { refresh: () => { if (!list.hidden) draw(); } };
}

/** Wires Brand → Item fields inside a form. Item only offers the chosen brand's items. */
function wireBrandItem(form, gearNameOrFn, bName, mName) {
  const gn = () => typeof gearNameOrFn === 'function' ? gearNameOrFn() : gearNameOrFn;
  const bIn = form.elements[bName || 'Brand'], mIn = form.elements[mName || 'Model'];
  const sync = () => {
    const has = !!bIn.value.trim();
    mIn.disabled = !has;
    mIn.placeholder = has ? (itemList(bIn.value, gn()).length ? 'Start typing to pick a model' : 'No items for this brand yet — type to add one') : 'Pick a brand first';
  };
  wireCombo(bIn, { options: brandList, noun: 'brand', empty: 'No brands yet — type one to add it',
    onPick: v => { if (mIn.value && !itemList(v, gn()).some(i => lcs(i) === lcs(mIn.value))) mIn.value = ''; sync(); if (v) setTimeout(() => mIn.focus(), 0); },
    onType: () => { if (mIn.value && !itemList(bIn.value, gn()).some(i => lcs(i) === lcs(mIn.value))) mIn.value = ''; sync(); } });
  wireCombo(mIn, { options: () => itemList(bIn.value, gn()), noun: 'item', empty: 'No items for this brand yet — type one to add it' });
  sync();
  return { sync, gearChanged: () => { if (mIn.value && !itemList(bIn.value, gn()).some(x => lcs(x) === lcs(mIn.value))) mIn.value = ''; sync(); } };
}

/** Before saving: brand is required; anything typed that isn't in the list yet is confirmed so typos don't become new brands. */
async function checkBrandItem(form, gearName, required, bName, mName, label) {
  required = required || ['Brand'];
  const bIn = form.elements[bName || 'Brand'], mIn = form.elements[mName || 'Model'];
  const brand = bIn.value.trim(), item = mIn.value.trim();
  if (!brand && required.includes('Brand')) { toast((label ? label + ' brand' : 'Brand') + ' is required for this item.', 'bad'); bIn.focus(); return null; }
  if (!brand) return { Brand: '', Model: '' };
  if (!item && required.includes('Model')) { toast((label ? label + ' model' : 'Item') + ' is required for this item.', 'bad'); mIn.focus(); return null; }
  const knownB = brandList().find(b => lcs(b) === lcs(brand));
  if (!knownB && bIn.dataset.confirmed !== lcs(brand) && !(await confirmBox('“' + esc(brand) + '” isn’t in the brand list yet. Add it as a new brand?', 'Add brand'))) return null;
  const knownI = itemList(brand, gearName).find(i => lcs(i) === lcs(item));
  if (item && !knownI && mIn.dataset.confirmed !== lcs(item) && !(await confirmBox('“' + esc(item) + '” isn’t listed under ' + esc(knownB || brand) + ' yet. Add it as a new item?', 'Add item'))) return null;
  return { Brand: knownB || brand, Model: knownI || item };
}

route(/^spec\/([^/]+)$/, async (specId, q) => {
  const ctx = await memberContext(q);
  const spec = (S.boot.specialties || []).find(s => s.SpecialtyID === specId);
  if (!spec) { location.hash = '#/personal' + ctx.qs; return; }
  const gear = ctx.gear.filter(g => g.SpecialtyID === specId).sort((a, b) => (Number(a.Order) || 999) - (Number(b.Order) || 999));
  const since = q && /^\d{4}-\d\d-\d\d$/.test(q.since || '') ? q.since : ''; // opened from Inventory completion
  const d = S.drafts['spec:' + ctx.email + ':' + specId];
  setPage(spec.Name, (ctx.self ? '' : '<div class="ok-msg">' + esc(ctx.name) + '</div>') +
    '<a class="rigcard" style="background:var(--brand-2)" href="#/speccheck/' + specId + ctx.qs + '"><b>✓ Check all ' + esc(spec.Name.toLowerCase()) + '</b><span>' + (d ? 'Check in progress — tap to continue' : 'Go down the list and mark each item good, missing or damaged') + '</span></a>' +
    '<div class="section-title">Items</div><div class="list">' + gear.map(g => notIssuedG(g) ?
      '<a class="li notissued" href="#/item/' + g.GearID + ctx.qs + '"><div class="grow"><div class="t">' + esc(g.Name) + '</div><div class="s">Not issued to ' + (ctx.self ? 'you' : esc(ctx.name)) + '</div></div><span class="chip">Not issued</span><span class="chev">›</span></a>' :
      '<a class="li" href="#/item/' + g.GearID + ctx.qs + '"><div class="grow"><div class="t">' + esc(g.Name) + (svcMonthsFor(g.TypeID) && ['overdue', 'soon'].includes(svcState(g.LastService, svcMonthsFor(g.TypeID)).s) ? ' ' + svcChip(g.LastService, svcMonthsFor(g.TypeID)) : '') + '</div>' + (gearSub(g) ? '<div class="s">' + gearSub(g) + '</div>' : '') +
      (missingReq(g).length ? '<div class="warn-tag">⚠ ' + esc(needsText(missingReq(g))) + '</div>' : '') +
      (g.LastChecked ? '<div class="s">Checked ' + fmtDate(g.LastChecked) + (g.LastNote ? ' — ' + esc(g.LastNote) : '') + '</div>' : '') + '</div>' +
      (since && (!g.LastChecked || new Date(g.LastChecked).getTime() < new Date(since + 'T00:00:00').getTime()) ? '<span class="chip warn">Not since ' + ddmmyy(since) + '</span>' : chip(g.LastStatus, true)) + '<span class="chev">›</span></a>'
    ).join('') + (gear.length ? '' : '<div class="empty">No items.</div>') + '</div>' +
    '<button class="btn block" id="addItem">+ Add an item</button>', { back: '#/personal' + ctx.qs, refreshable: ctx.self });
  $('#addItem').onclick = async () => {
    const v = await formModal({ title: 'Add an item to ' + spec.Name, submit: 'Next', intro: 'Next you’ll pick its brand and fill in its details.', fields: [{ name: 'Name', label: 'What is it?', required: true, placeholder: 'e.g. Dive light, spare gloves' }] });
    if (!v) return;
    const g = { GearID: uid('PG'), SpecialtyID: specId, MemberEmail: ctx.email, LastStatus: '', Name: v.Name };
    enqueue({ kind: 'gear', gear: g });
    location.hash = '#/item/' + g.GearID + ctx.qs;
  };
});

route(/^item\/([^/]+)$/, async (gearId, q) => {
  const ctx = await memberContext(q);
  const g = ctx.gear.find(x => x.GearID === gearId);
  if (!g) { setPage('Item', '<div class="empty">This item was removed.</div>', { back: '#/personal' + ctx.qs }); return; }
  const spec = (S.boot.specialties || []).find(s => s.SpecialtyID === g.SpecialtyID) || { Name: '' };
  const owners = settings().owners || [];
  const ownerOpts = [['', '— choose —']].concat(owners.map(o => [o, o]));
  if (g.Owner && !owners.includes(g.Owner)) ownerOpts.push([g.Owner, g.Owner]);
  const hasPrev = !!(g.Brand || g.Size || g.Serial || g.IssueDate || g.Owner);
  const req = reqFor(g), miss = missingReq(g);
  const parts = gearParts(g);
  const star = f => req.includes(f) ? ' *' : '';
  const who = ctx.self ? 'you' : ctx.name;
  const setIssued = (v) => { enqueue({ kind: 'gear', gear: { GearID: g.GearID, MemberEmail: ctx.email, Issued: v } }); toast(v === 'No' ? 'Marked not issued.' : 'Marked issued.'); window.scrollTo(0, 0); render(); };
  const ask = !g.Issued && !hasPrev && !g.LastStatus && !g.Model && !g.Notes;
  if (ask || notIssuedG(g)) {
    setPage(g.Name, (ctx.self ? '' : '<div class="ok-msg">' + esc(ctx.name) + '</div>') +
      '<div class="card center issuedq"><div class="muted small">' + esc(spec.Name) + '</div><div style="font-size:22px;font-weight:700;margin:2px 0 14px">' + esc(g.Name) + '</div>' +
      (ask ? '<div style="font-size:17px;margin-bottom:14px">Was ' + (ctx.self ? 'this' : 'a ' + esc(g.Name.toLowerCase())) + ' issued to ' + esc(who) + '?</div>' +
          '<div class="btns" style="justify-content:center"><button class="btn primary" id="issYes">Yes, ' + (ctx.self ? 'I have it' : 'issued') + '</button><button class="btn" id="issNo">No, not issued</button></div>' +
          '<div class="help" style="margin-top:10px">Yes opens its details and inspection. Not issued skips it in inventories and doesn’t count against completion.</div>'
        : '<span class="chip">Not issued</span><div style="margin:12px 0">' + (ctx.self ? 'You said this wasn’t issued to you' : esc(ctx.name) + ' wasn’t issued this') + (g.UpdatedAt ? ' (' + fmtDate(g.UpdatedAt) + ')' : '') + '. It’s skipped in inventories and doesn’t count against completion.</div>' +
          '<button class="btn primary block" id="issYes">It’s been issued to ' + (ctx.self ? 'me' : esc(ctx.name.split(' ')[0])) + ' now</button>') + '</div>' +
      '<div class="btns" style="margin-top:14px"><button class="btn" id="renItem">Rename</button><button class="btn danger" id="rmItem">Remove this item</button></div>', { back: '#/spec/' + g.SpecialtyID + ctx.qs });
    $('#issYes').onclick = () => setIssued('Yes');
    if ($('#issNo')) $('#issNo').onclick = () => setIssued('No');
    wireItemActions(g, ctx);
    return;
  }
  let pick = '';
  const inspectHtml = '<div class="section-title">Inspect this item</div><div class="card">' +
    '<div class="seg" id="insSeg"><button type="button" data-s="Present" class="good">✓ Good</button><button type="button" data-s="Damaged" class="warn">Damaged</button><button type="button" data-s="Missing" class="bad">Missing</button></div>' +
    '<label class="f" style="margin-top:12px"><span>Note (optional)</span><textarea id="insNote" rows="2" placeholder="e.g. small tear at left wrist seal"></textarea></label>' +
    '<button class="btn primary block" id="insSave" disabled>Save inspection</button><div class="help center">Date and time are stamped automatically.</div></div>';
  const detailsHtml = '<div class="section-title">Details</div><form class="card" id="detForm" novalidate>' +
    '<div class="f"><span>Issued to ' + esc(who) + '?</span><div class="seg" id="issSeg"><button type="button" class="good on">Yes</button><button type="button" data-no="1">Not issued</button></div></div>' +
    (miss.length ? '<div class="lastfound" style="margin-bottom:12px"><b class="h">Required for this item</b>Please fill in: <b>' + esc(miss.map(f => REQ_LABEL[f]).join(', ')) + '</b>.</div>' :
      hasPrev ? '<div class="ok-msg small" style="margin-bottom:12px">Loaded from the last inventory' + (g.UpdatedAt ? ' (' + fmtDate(g.UpdatedAt) + ')' : '') + '. Only change what’s different.</div>' : '') +
    (parts.length ? (!partsFilled(parts) && (g.Brand || g.Serial || g.Model) ? '<div class="lastfound" style="margin-bottom:10px"><b class="h">Recorded before parts were set up</b>' + esc([g.Brand, g.Model, g.Serial && 'SN ' + g.Serial].filter(Boolean).join(' · ')) + ' — enter it under the right part below.</div>' : '') +
        parts.map((p, i) => '<div class="partblock"><div class="parthead">' + esc(p.name) + '</div>' +
          comboHtml('Brand_' + i, p.brand, 'Brand', 'Start typing a brand', req.includes('Brand')) + comboHtml('Model_' + i, p.model, 'Model', 'Pick a brand first', req.includes('Model')) +
          '<label class="f"><span>Serial number' + star('Serial') + '</span><input name="Serial_' + i + '" type="text" autocomplete="off" value="' + esc(p.serial) + '"></label></div>').join('')
      : comboHtml('Brand', g.Brand, 'Brand', 'Start typing a brand', req.includes('Brand')) + comboHtml('Model', g.Model, 'Item', 'Pick a brand first', req.includes('Model'))) +
    '<div class="row"><label class="f grow"><span>Size' + star('Size') + '</span><input name="Size" type="text" value="' + esc(g.Size) + '"></label>' +
    '<label class="f grow"><span>Owner' + star('Owner') + '</span><select name="Owner">' + ownerOpts.map(o => '<option value="' + esc(o[0]) + '"' + (o[0] === (g.Owner || '') ? ' selected' : '') + '>' + esc(o[1]) + '</option>').join('') + '</select></label></div>' +
    (parts.length ? '' : '<label class="f"><span>Serial number' + star('Serial') + '</span><input name="Serial" type="text" autocomplete="off" value="' + esc(g.Serial) + '"></label>') +
    '<label class="f"><span>Issue date' + star('IssueDate') + '</span><input name="IssueDate" type="date" value="' + esc(g.IssueDate) + '"></label>' +
    '<label class="f"><span>Notes</span><textarea name="Notes" rows="2">' + esc(g.Notes) + '</textarea></label>' +
    (req.length ? '<div class="help" style="margin:-4px 0 10px">* required for this item</div>' : '') +
    '<button class="btn primary block" type="submit">Save details</button></form>';
  setPage(g.Name, (ctx.self ? '' : '<div class="ok-msg">' + esc(ctx.name) + '</div>') +
    '<div class="card"><div class="row"><div class="grow"><div class="muted small">' + esc(spec.Name) + '</div><div style="font-size:20px;font-weight:700">' + esc(g.Name) + ' <button class="linkbtn small" id="renItem">Rename</button></div>' +
    (g.Brand ? '<div class="small">' + esc([g.Brand, g.Model].filter(Boolean).join(' — ')) + '</div>' : '') + '</div>' + chip(g.LastStatus, true) + '</div>' +
    (g.LastChecked ? '<div class="small muted" style="margin-top:6px">Last inspected ' + fmtDT(g.LastChecked) + (g.LastCheckedBy ? ' by ' + esc(g.LastCheckedBy) : '') + '</div>' : '<div class="small muted" style="margin-top:6px">Never inspected</div>') +
    (g.LastNote ? '<div class="damage-note">' + esc(g.LastNote) + '</div>' : '') + '</div>' +
    (isOldG(g) ? '<div class="lastfound"><b class="h">Old item</b>' + (ctx.self ? 'You' : esc(ctx.name)) + ' kept this after a replacement was issued. Inventory it like the others until it’s returned.' +
      '<button class="btn primary block" id="retOld" style="margin-top:8px">Returned to Team gear</button></div>' : '') +

    (svcMonthsFor(g.TypeID) && !notIssuedG(g) ? svcBoxHtml({ last: g.LastService, by: g.ServiceBy, note: g.ServiceNote }, svcMonthsFor(g.TypeID)) : '') +

    // Required details missing (e.g. a newly added item): ask for them first.
    (miss.length ? detailsHtml + inspectHtml : inspectHtml + detailsHtml) +

    (isOldG(g) ? '' : '<button class="btn block" id="replBtn" style="margin-top:12px">🔁 New / replacement issued</button>' +
      '<div class="help" style="margin-top:-4px">Got a new one? Records the old ' + esc(g.Name.toLowerCase()) + (g.Serial ? ' (serial ' + esc(g.Serial) + ')' : '') + ' in the gear history, then starts fresh details for the new one.</div>') +
    '<div class="section-title">Inspection history</div><div class="list" id="hist"><div class="empty">' + (navigator.onLine ? 'Loading…' : 'Available when online.') + '</div></div>' +
    '<button class="btn danger block" id="rmItem">Remove this item</button>', { back: '#/spec/' + g.SpecialtyID + ctx.qs });

  const form = $('#detForm');
  if (parts.length) parts.forEach((p, i) => wireBrandItem(form, [p.name, g.Name], 'Brand_' + i, 'Model_' + i));
  else wireBrandItem(form, g.Name);
  const paint = () => { $$('#insSeg button').forEach(b => b.classList.toggle('on', b.dataset.s === pick)); $('#insSave').disabled = !pick; };
  $$('#insSeg button').forEach(b => b.onclick = () => {
    pick = b.dataset.s; paint();
    // Same problem as last time? Bring the last note back so it doesn't have to be retyped.
    const n = $('#insNote');
    if (pick !== 'Present' && !n.value.trim() && g.LastStatus === pick && g.LastNote) n.value = g.LastNote;
  });
  $('#insSave').onclick = () => {
    const note = $('#insNote').value.trim();
    if (pick !== 'Present' && !note && !confirm('Add a note about what is wrong? Tap Cancel to add one, OK to save without.')) return;
    enqueue({ kind: 'inventory', type: 'Personal', memberEmail: ctx.email, specialtyId: g.SpecialtyID, completedAt: new Date().toISOString(), notes: '',
      lines: [{ kind: 'Personal', refId: g.GearID, name: g.Name, status: pick, note }] });
    toast(pick === 'Present' ? 'Inspection saved.' : 'Inspection saved — an alert will be emailed.');
    render();
  };
  form.onsubmit = async e => {
    e.preventDefault();
    const v = { Size: form.elements.Size.value.trim(), Owner: form.elements.Owner.value, IssueDate: form.elements.IssueDate.value, Notes: form.elements.Notes.value.trim() };
    if (!parts.length) v.Serial = form.elements.Serial.value.trim();
    if (parts.length) {
      const out = [];
      for (let i = 0; i < parts.length; i++) {
        const serial = form.elements['Serial_' + i].value.trim();
        if (req.includes('Serial') && !serial) { toast(parts[i].name + ' serial number is required for this item.', 'bad'); form.elements['Serial_' + i].focus(); return; }
        const bm = await checkBrandItem(form, [parts[i].name, g.Name], req, 'Brand_' + i, 'Model_' + i, parts[i].name);
        if (!bm) return;
        out.push({ name: parts[i].name, brand: bm.Brand, model: bm.Model, serial });
      }
      const empty2 = ['Size', 'IssueDate', 'Owner'].filter(f => req.includes(f) && !v[f]);
      if (empty2.length) { toast(REQ_LABEL[empty2[0]] + ' is required for this item.', 'bad'); form.elements[empty2[0]].focus(); return; }
      Object.assign(v, partsSummary(out), { Parts: JSON.stringify(out) });
      enqueue({ kind: 'gear', gear: Object.assign({ GearID: g.GearID, MemberEmail: ctx.email }, v) });
      toast('Details saved.');
      render();
      return;
    }
    const empty = ['Size', 'Serial', 'IssueDate', 'Owner'].filter(f => req.includes(f) && !v[f]);
    if (empty.length) {
      toast(REQ_LABEL[empty[0]] + ' is required for this item.', 'bad');
      $$('#detForm .f').forEach(l => l.classList.toggle('need', empty.some(f => l.querySelector('[name="' + f + '"]'))));
      form.elements[empty[0]].focus(); return;
    }
    const bm = await checkBrandItem(form, g.Name, req);
    if (!bm) return;
    Object.assign(v, bm);
    enqueue({ kind: 'gear', gear: Object.assign({ GearID: g.GearID, MemberEmail: ctx.email }, v) });
    toast('Details saved.');
    render();
  };
  if ($('#replBtn')) $('#replBtn').onclick = () => replaceFlow(g, ctx);
  if ($('#svcLog')) $('#svcLog').onclick = () => svcLogModal('Service — ' + g.Name + (ctx.self ? '' : ' (' + ctx.name + ')'), [{ kind: 'member', id: g.GearID }], async () => { await afterGearChange(ctx); render(); });
  if ($('#retOld')) $('#retOld').onclick = () => returnOldFlow(g, ctx);
  $('#issSeg [data-no]').onclick = async () => {
    if (!(await confirmBox('Mark <b>' + esc(g.Name) + '</b> as not issued to ' + esc(who) + '? It will be skipped in inventories. Details already entered are kept.', 'Not issued'))) return;
    setIssued('No');
  };
  wireItemActions(g, ctx);
  if (navigator.onLine && apiConfigured()) {
    api('itemHistory', { gearId }).then(r => {
      const h = $('#hist'); if (!h) return;
      h.innerHTML = r.rows.length ? r.rows.map(x => '<div class="li static"><div class="grow"><div class="t">' + fmtDT(x.at) + '</div><div class="s">' + esc(x.by) + (x.note ? ' — ' + esc(x.note) : '') + '</div></div>' + chip(x.status, true) + '</div>').join('') : '<div class="empty">No inspections yet.</div>';
    }).catch(() => { const h = $('#hist'); if (h) h.innerHTML = '<div class="empty">Could not load history.</div>'; });
  }
});

const isOldG = g => String(g.Old) === 'Yes';
const svcTitle = () => { const ts = ((S.boot && S.boot.gearTypes) || []).filter(t => Number(t.ServiceMonths) > 0); return ts.length === 1 ? ts[0].Name.replace(/\s*\(old\)$/, '') + ' servicing' : 'Gear servicing'; };
/* ---------- servicing (e.g. regs every 2 years) ---------- */
const svcMonthsFor = typeId => { const t = ((S.boot && S.boot.gearTypes) || []).find(x => x.TypeID === typeId); return t ? Number(t.ServiceMonths) || 0 : 0; };
/** Good through the end of the month it comes due (same rule as cylinders). */
function svcDue(last, months) {
  if (!/^\d{4}-\d\d-\d\d$/.test(String(last || '')) || !months) return '';
  const [y, m] = last.split('-').map(Number); const end = new Date(y, m - 1 + months + 1, 0);
  return end.getFullYear() + '-' + String(end.getMonth() + 1).padStart(2, '0') + '-' + String(end.getDate()).padStart(2, '0');
}
function svcState(last, months) {
  const due = svcDue(last, months); if (!due) return { s: 'none', due: '' };
  const t = todayISO(), soon = new Date(); soon.setDate(soon.getDate() + 60);
  const soonIso = soon.getFullYear() + '-' + String(soon.getMonth() + 1).padStart(2, '0') + '-' + String(soon.getDate()).padStart(2, '0');
  return { s: due < t ? 'overdue' : due <= soonIso ? 'soon' : 'ok', due };
}
function svcChip(last, months) {
  const st = svcState(last, months);
  return st.s === 'none' ? '<span class="chip warn">No service date</span>' : st.s === 'overdue' ? '<span class="chip bad">Service overdue</span>'
    : st.s === 'soon' ? '<span class="chip warn">Service due ' + ddmmyy(st.due) + '</span>' : '<span class="chip good">Serviced</span>';
}
function svcBoxHtml(x, months) {
  const st = svcState(x.last, months);
  return '<div class="section-title">Service (every ' + plural(months, 'month') + ')</div><div class="card"><div class="row"><div class="grow">' +
    (x.last ? 'Last serviced ' + fmtDate(x.last) + (x.by ? ' by ' + esc(x.by) : '') + '<div class="small muted">Next due ' + fmtDate(st.due) + '</div>' : 'No service date recorded') +
    (x.note ? '<div class="small">' + esc(x.note) + '</div>' : '') + '</div>' + svcChip(x.last, months) + '</div>' +
    (isAdmin() ? '<button class="btn block" id="svcLog" style="margin-top:10px">Log service</button>' : '') + '</div>';
}
async function svcLogModal(title, items, after) {
  if (!needOnline()) return;
  const v = await formModal({ title, submit: 'Save', values: { date: todayISO() },
    fields: [{ name: 'date', label: 'Service date', type: 'date', required: true }, { name: 'by', label: 'Serviced by', placeholder: 'e.g. shop or technician' }, { name: 'note', label: 'Notes', placeholder: 'e.g. full service kit, IP checked' }] });
  if (!v) return;
  try { const r = await api('gearService', { items, date: v.date, by: v.by, note: v.note }); toast('Service logged for ' + plural(r.serviced, 'item') + '.'); if (after) await after(); }
  catch (e) { toast(e.message, 'bad'); }
}
const gearHasDetails = g => !notIssuedG(g) && (['Brand', 'Model', 'Serial', 'Size'].some(f => String(g[f] || '').trim()) || partsFilled(gearParts(g)));
async function afterGearChange(ctx) {
  if (ctx.self) { try { await refreshBoot(false); } catch (e) { /* offline */ } }
  else S.memberView = null;
}
/** What happened to the old one, then where the new one comes from (admins can pick from Team gear stock). */
async function replaceFlow(g, ctx) {
  if (!needOnline()) return;
  const owners = settings().owners || [];
  const has = gearHasDetails(g);
  const desc = [g.Brand, g.Model, g.Size && 'size ' + g.Size, g.Serial && 'serial ' + g.Serial].filter(Boolean).join(', ');
  const fields = [];
  if (has) fields.push({ name: 'oldTo', label: 'What happened to the ' + g.Name.toLowerCase() + ' being replaced?', type: 'select', options: [['', '— choose —'], ['stock', 'Returned to Team gear stock'], ['keep', (ctx.self ? 'I’m' : ctx.name.split(' ')[0] + ' is') + ' keeping the one being replaced too']], required: true,
      help: 'If kept, the one being replaced is listed as “' + g.Name + ' (old)” and still needs inventorying until it’s returned. The new one is listed as “' + g.Name + '”.' },
    { name: 'owner', label: 'If returned: whose stock?', type: 'select', options: owners.map(o => [o, o]), help: 'Defaults to the owner on the one being replaced.' },
    { name: 'note', label: 'Condition / reason (optional)', placeholder: 'e.g. torn seal, worn out, wrong size' });
  if (isAdmin()) fields.push({ name: 'source', label: 'The new one', type: 'select', options: [['type', 'Type in its details'], ['stock', 'Pick it from Team gear stock']] });
  fields.push({ name: 'issueDate', label: 'Date the new one was issued', type: 'date' });
  const v = await formModal({ title: 'New ' + g.Name.toLowerCase() + ' issued', submit: 'Continue',
    intro: has ? 'Being replaced: <b>' + esc(desc || g.Name) + '</b>. Its details are saved in the gear history, and you’ll enter the new one’s details next.' : 'Records that a new ' + esc(g.Name.toLowerCase()) + ' was issued.',
    values: { owner: owners.includes(g.Owner) ? g.Owner : owners[0], source: 'type', issueDate: todayISO() }, fields });
  if (!v) return;
  if (has && !v.oldTo) { toast('Say what happened to the old one.', 'bad'); return; }
  let stockId = '';
  if (v.source === 'stock') {
    let tl; try { tl = await api('teamList', {}); } catch (e) { toast(e.message, 'bad'); return; }
    const avail = tl.items.filter(t => t.status === 'In stock' && t.typeId === g.TypeID);
    if (!avail.length) { toast('No ' + g.Name + ' in Team gear stock. Add it in Team gear, or type in the details.', 'bad'); return; }
    const pick = await formModal({ title: 'Pick from Team gear', submit: 'Issue', fields: [{ name: 'id', label: g.Name + ' in stock', type: 'select', required: true,
      options: [['', '— choose —']].concat(avail.map(t => [t.id, t.owner + ' · ' + [t.brand, t.model, t.size && 'size ' + t.size, t.serial && 'SN ' + t.serial].filter(Boolean).join(' · ')])) }] });
    if (!pick || !pick.id) return;
    stockId = pick.id;
  }
  try {
    await api('gearReplace', { gearId: g.GearID, oldTo: v.oldTo, owner: v.owner, note: v.note, issueDate: v.issueDate, stockId });
  } catch (e) { toast(e.message, 'bad'); return; }
  await afterGearChange(ctx);
  toast(stockId ? 'Issued from Team gear.' : 'Saved. Enter the new ' + g.Name.toLowerCase() + '’s details.');
  window.scrollTo(0, 0); render();
}
async function returnOldFlow(g, ctx) {
  if (!needOnline()) return;
  const owners = settings().owners || [];
  const v = await formModal({ title: 'Return ' + g.Name, submit: 'Returned', intro: 'It moves into Team gear stock and comes off ' + (ctx.self ? 'your' : esc(ctx.name) + '’s') + ' list.',
    values: { owner: owners.includes(g.Owner) ? g.Owner : owners[0] },
    fields: [{ name: 'owner', label: 'Whose stock?', type: 'select', options: owners.map(o => [o, o]) }, { name: 'note', label: 'Condition (optional)' }] });
  if (!v) return;
  try { await api('gearReturnOld', { gearId: g.GearID, owner: v.owner, note: v.note }); } catch (e) { toast(e.message, 'bad'); return; }
  await afterGearChange(ctx);
  toast('Returned to Team gear.');
  location.hash = '#/spec/' + g.SpecialtyID + ctx.qs;
}

function wireItemActions(g, ctx) {
  $('#renItem').onclick = async () => {
    const v = await formModal({ title: 'Rename item', values: { Name: g.Name }, fields: [{ name: 'Name', label: 'Item', required: true }] });
    if (!v) return;
    enqueue({ kind: 'gear', gear: { GearID: g.GearID, MemberEmail: ctx.email, Name: v.Name } });
    render();
  };
  $('#rmItem').onclick = async () => {
    if (!(await confirmBox('Remove <b>' + esc(g.Name) + '</b> from ' + (ctx.self ? 'your' : esc(ctx.name) + '’s') + ' inventory? Its history stays in the sheet.', 'Remove', true))) return;
    enqueue({ kind: 'gearRemove', gearId: g.GearID });
    location.hash = '#/spec/' + g.SpecialtyID + ctx.qs;
  };
}

/* ---------- reusable checklist rows ---------- */
function ckRow(ref, name, sub, state, warn, personal) {
  const s = state || {};
  return '<div class="ck-row' + (s.status ? ' st-' + s.status : '') + '" data-ref="' + esc(ref) + '" id="row-' + esc(ref) + '">' +
    '<button type="button" class="ck-main"><span class="ck-box">' + (s.status === 'Present' ? '✓' : s.status === 'Missing' ? '✕' : s.status === 'Damaged' ? '!' : '') + '</span>' +
    '<span class="grow"><div class="ck-name">' + name + '</div>' + (sub ? '<div class="ck-sub">' + sub + '</div>' : '') +
    (s.status && s.status !== 'Present' ? '<div class="ck-note"><b>' + esc(s.status) + '</b>' + (s.note ? ' — ' + esc(s.note) : '') + '</div>' : '') +
    (warn ? '<div class="warn-tag">⚠ Last check: ' + esc(warn.status) + (warn.note ? ' — ' + esc(warn.note) : '') + '</div>' : '') + '</span></button>' +
    '<button type="button" class="ck-more" aria-label="Missing or damaged">⋯</button></div>';
}

/** Wire tap (= present / clear) and ⋯ (= missing/damaged) for every .ck-row in the page. */
function wireChecklist(d, names, rerender, labels, prev) {
  $$('.ck-row').forEach(row => {
    const ref = row.dataset.ref;
    $('.ck-main', row).onclick = () => {
      const cur = d.lines[ref];
      if (cur && cur.status === 'Present') delete d.lines[ref];
      else if (cur && cur.status !== 'Present') { /* keep problem; open editor */ return $('.ck-more', row).click(); }
      else d.lines[ref] = { status: 'Present', note: '' };
      saveDrafts(); rerender();
    };
    $('.ck-more', row).onclick = async () => {
      const r = await statusModal(names[ref] || '', d.lines[ref] || {}, labels, prev && prev[ref]);
      if (!r) return;
      if (r.clear) delete d.lines[ref]; else d.lines[ref] = { status: r.status, note: r.note };
      saveDrafts(); rerender();
    };
  });
}

function submitBar(done, total, label) {
  return '<div class="submitbar"><div class="inner"><div class="grow progress"><b>' + done + ' of ' + total + '</b> checked</div><button class="btn primary" id="submitBtn">' + esc(label || 'Submit') + '</button></div></div>';
}

function keepScrollRender(fn) { const y = window.scrollY; fn(); window.scrollTo(0, y); }

/* ---------- personal: check a whole category ---------- */
route(/^speccheck\/([^/]+)$/, async (specId, q) => {
  const ctx = await memberContext(q);
  const spec = (S.boot.specialties || []).find(s => s.SpecialtyID === specId);
  if (!spec) { location.hash = '#/personal'; return; }
  const key = 'spec:' + ctx.email + ':' + specId;
  const d = draft(key);
  const draw = () => {
    const skipped = ctx.gear.filter(g => g.SpecialtyID === specId && notIssuedG(g));
    const gear = ctx.gear.filter(g => g.SpecialtyID === specId && !notIssuedG(g));
    Object.keys(d.lines).forEach(k => { if (!gear.some(g => g.GearID === k)) delete d.lines[k]; });
    const prob = gear.filter(g => g.LastStatus === 'Missing' || g.LastStatus === 'Damaged');
    const names = {}; gear.forEach(g => { names[g.GearID] = g.Name; });
    const done = gear.filter(g => d.lines[g.GearID]).length;
    setPage('Check ' + spec.Name, (ctx.self ? '' : '<div class="ok-msg">' + esc(ctx.name) + '</div>') +
      (prob.length ? '<div class="lastfound"><b class="h">Last check found</b><ul>' + prob.map(g => '<li><b>' + esc(g.Name) + '</b>: ' + esc(g.LastStatus) + (g.LastNote ? ' — ' + esc(g.LastNote) : '') + ' <span class="muted small">(' + fmtDate(g.LastChecked) + ')</span></li>').join('') + '</ul></div>' : '') +
      '<div class="row" style="margin-bottom:8px"><div class="grow small muted">Tap = good · ⋯ = missing / damaged</div><button class="btn small" id="allBtn">Check all</button></div>' +
      '<div class="ck">' + gear.map(g => ckRow(g.GearID, esc(g.Name), (gearSub(g) || '') + (missingReq(g).length ? '<div class="warn-tag">⚠ ' + esc(needsText(missingReq(g))) + ' — add on the item page</div>' : ''), d.lines[g.GearID], (g.LastStatus === 'Missing' || g.LastStatus === 'Damaged') ? { status: g.LastStatus, note: g.LastNote } : null, true)).join('') + '</div>' +
      (skipped.length ? '<div class="small muted" style="margin:8px 2px">Not issued (skipped): ' + skipped.map(g => esc(g.Name)).join(', ') + '. Change that on the item’s page.</div>' : '') +
      '<label class="f"><span>Notes for this check (optional)</span><textarea id="ckNotes" rows="2">' + esc(d.notes) + '</textarea></label>' +
      submitBar(done, gear.length, 'Submit'), { back: '#/spec/' + specId + ctx.qs, keepScroll: true });
    const prev = {}; prob.forEach(g => { prev[g.GearID] = { status: g.LastStatus, note: g.LastNote }; });
    wireChecklist(d, names, () => keepScrollRender(draw), { Present: 'Good' }, prev);
    $('#ckNotes').oninput = e => { d.notes = e.target.value; saveDrafts(); };
    $('#allBtn').onclick = () => { gear.forEach(g => { if (!d.lines[g.GearID]) d.lines[g.GearID] = { status: 'Present', note: '' }; }); saveDrafts(); keepScrollRender(draw); };
    $('#submitBtn').onclick = () => {
      const missing = gear.filter(g => !d.lines[g.GearID]);
      if (missing.length) { toast(plural(missing.length, 'item') + ' not marked yet.', 'bad'); const el = $('#row-' + missing[0].GearID); if (el) { el.scrollIntoView({ block: 'center' }); el.classList.add('flash'); } return; }
      enqueue({ kind: 'inventory', type: 'Personal', memberEmail: ctx.email, specialtyId: specId, completedAt: new Date().toISOString(), notes: d.notes,
        lines: gear.map(g => ({ kind: 'Personal', refId: g.GearID, name: g.Name, status: d.lines[g.GearID].status, note: d.lines[g.GearID].note })) });
      const bad = gear.filter(g => d.lines[g.GearID].status !== 'Present').length;
      dropDraft(key);
      toast(bad ? 'Saved. ' + plural(bad, 'problem') + ' — alert email will be sent.' : 'Saved — all good.');
      location.hash = '#/spec/' + specId + ctx.qs;
    };
  };
  window.scrollTo(0, 0);
  draw();
});

/* =====================================================================
 *  Group gear: agencies → vehicles → bags
 * ===================================================================== */
const vehBags = vid => st().bags.filter(b => b.VehicleID === vid);
const isBoat = v => !!v && v.Kind === 'Boat';
const lastBoat = id => ((S.boot.lastChecks || {}).boat || {})[id];
const boatInfo = v => [v.BoatType && v.BoatType + ' boat', [v.Brand, v.Model].filter(Boolean).join(' '),
  v.BoatType === 'Power' && [v.MotorBrand, v.MotorSize].filter(Boolean).join(' ') && 'motor ' + [v.MotorBrand, v.MotorSize].filter(Boolean).join(' '),
  v.BoatType === 'Power' && v.Battery && (v.Battery === 'Yes' ? 'battery' : 'no battery')].filter(Boolean).join(' · ');
const vehComps = vid => st().compartments.filter(c => c.VehicleID === vid);

/* ---------- compartment photos: only references are in the app; each photo is fetched when tapped (never stored) ---------- */
const compPhotoList = c => { try { const a = JSON.parse((c && c.Photos) || '[]'); return Array.isArray(a) ? a : []; } catch (e) { return []; } };
const photoLink = c => { const n = compPhotoList(c).length; return n ? '<button type="button" class="photolink" data-photos="' + esc(c.CompartmentID) + '">📷 ' + (n > 1 ? n + ' photos' : 'Photo') + '</button>' : ''; };
const photoCache = new Map(); // this visit only
async function showCompPhotos(cid, start) {
  const c = st().compartments.find(x => x.CompartmentID === cid); if (!c) return;
  const list = compPhotoList(c); if (!list.length) return;
  const v = st().vehicles.find(x => x.VehicleID === c.VehicleID) || {};
  let i = Math.max(0, Math.min(list.length - 1, Number(start) || 0));
  const box = () => $('#modalRoot .photobox');
  const draw = () => {
    const p = list[i];
    $('#modalRoot').innerHTML = '<div class="modal-back"><div class="modal photomodal" role="dialog" aria-label="Compartment photo"><h3>' + esc(v.Name ? v.Name + ' — ' : '') + esc(c.Name) + '</h3>' +
      '<div class="photobox"><div class="muted">Loading photo…</div></div>' + (p.c ? '<div class="small" style="margin-top:6px">' + esc(p.c) + '</div>' : '') +
      '<div class="small muted">' + (list.length > 1 ? (i + 1) + ' of ' + list.length + ' · ' : '') + 'Added ' + fmtDate(p.at) + (p.by ? ' by ' + esc(p.by) : '') + '</div>' +
      '<div class="btns" style="margin-top:10px">' + (list.length > 1 ? '<button class="btn" data-pv="-1"' + (i ? '' : ' disabled') + '>‹ Previous</button><button class="btn" data-pv="1"' + (i < list.length - 1 ? '' : ' disabled') + '>Next ›</button>' : '') +
      '<button class="btn primary" data-close>Close</button></div></div></div>';
    $('#modalRoot [data-close]').onclick = () => closeModal();
    $$('#modalRoot [data-pv]').forEach(b => b.onclick = () => { i += Number(b.dataset.pv); draw(); });
    $('#modalRoot .modal-back').onclick = e => { if (e.target.classList.contains('modal-back')) closeModal(); };
    load(p);
  };
  const load = async p => {
    let src = photoCache.get(p.f);
    if (!src) {
      if (navigator.onLine === false) { if (box()) box().innerHTML = '<div class="muted">Photos load when you have signal.</div>'; return; }
      try { const r = await api('photoGet', { compartmentId: cid, fileId: p.f }, { timeout: 60000 }); src = 'data:' + r.mime + ';base64,' + r.data; photoCache.set(p.f, src); }
      catch (e) { if (box()) box().innerHTML = '<div class="err-msg">' + esc(e.message) + '</div>'; return; }
    }
    if (box() && list[i].f === p.f) box().innerHTML = '<img src="' + src + '" alt="' + esc(c.Name) + '">';
  };
  draw();
}
document.addEventListener('click', e => {
  const b = e.target.closest && e.target.closest('[data-photos]');
  if (!b) return;
  e.preventDefault(); e.stopPropagation();
  showCompPhotos(b.dataset.photos, b.dataset.start);
}, true);
function bagStatus(bagId) {
  const lc = S.boot.lastChecks && S.boot.lastChecks.bag[bagId];
  if (!lc) return { s: 'Never checked' };
  return { s: lc.problems.length ? 'Deficient' : 'Good', at: lc.at, by: lc.by, pending: lc.pending, n: lc.problems.length };
}

/* ---------- Find an item (where it is: vehicle › compartment › bag) or a bag; or scan a bag label ---------- */
function bagFinderHtml(agencyId) {
  return '<div class="bagfind"><div class="row" style="gap:8px"><input type="search" id="bagSearch" class="grow" placeholder="Find an item or bag…" autocomplete="off">' +
    '<a class="btn" href="#/scan" title="Scan a bag label">📷 Scan</a></div><div id="bagHits"' + (agencyId ? ' data-ag="' + esc(agencyId) + '"' : '') + '></div></div>';
}
function wireBagFinder(onEmpty) {
  const inp = $('#bagSearch'), out = $('#bagHits'); if (!inp) return;
  const ag = out.dataset.ag || '';
  const vehs = {}; st().vehicles.forEach(v => { vehs[v.VehicleID] = v; });
  const comps = {}; st().compartments.forEach(c => { comps[c.CompartmentID] = c; });
  const ags = {}; st().agencies.forEach(a => { ags[a.AgencyID] = a; });
  const bags = {}; st().bags.forEach(b => { bags[b.BagID] = b; });
  const multiAg = st().agencies.length > 1 && !ag;
  // every place an item lives: vehicle (or boat) › compartment › bag
  const places = () => {
    const out2 = [];
    const add = (name, qty, v, c, b, href, extra) => { if (!v || !v.VehicleID || (ag && v.AgencyID !== ag)) return; out2.push({ name: String(name || '').trim(), qty: Number(qty) || 1, v, c: c || {}, b: b || null, href, extra: extra || '' }); };
    st().items.forEach(i => { const b = bags[i.BagID]; if (!b) return; add(i.Name, i.Qty, vehs[b.VehicleID], comps[b.CompartmentID], b, '#/bag/' + b.BagID, i.Kind === 'Harness' ? 'harness' : ''); });
    st().ropes.forEach(r => { const b = bags[r.BagID]; if (!b) return; add(r.Name || r.Code || 'Rope', 1, vehs[b.VehicleID], comps[b.CompartmentID], b, '#/bag/' + b.BagID + '?rope=' + r.RopeID, 'rope'); });
    st().large.forEach(l => { const v = vehs[l.VehicleID]; if (!v) return; add(l.Name, l.Qty, v, comps[l.CompartmentID], null, isBoat(v) ? '#/boat/' + v.VehicleID : compHref(v.VehicleID, comps[l.CompartmentID] ? l.CompartmentID : ''), 'large'); });
    return out2.filter(p => p.name);
  };
  let all = null;
  const locLine = p => (isBoat(p.v) ? '🚤 ' : '🚒 ') + esc(p.v.Name) + (p.c.Name ? ' › ' + esc(p.c.Name) : '') + (p.b ? ' › 🎒 ' + esc(p.b.Name) : p.extra === 'large' && !isBoat(p.v) ? ' › <i>not in a bag</i>' : '') +
    (multiAg ? ' <span class="muted">(' + esc((ags[p.v.AgencyID] || {}).Name || '') + ')</span>' : '');
  const show = () => {
    const t = inp.value.trim().toLowerCase();
    if (onEmpty) onEmpty(!t);
    if (!t) { out.innerHTML = ''; return; }
    const words = t.split(/\s+/);
    // items: every word in the item name or where it is, at least one in the name
    all = all || places();
    const groups = new Map();
    all.forEach(p => {
      const nm = p.name.toLowerCase(), where = [p.v.Name, p.c.Name, p.b && p.b.Name, (ags[p.v.AgencyID] || {}).Name].join(' ').toLowerCase();
      if (!words.some(w => nm.includes(w)) || !words.every(w => nm.includes(w) || where.includes(w))) return;
      const k = nm.replace(/\s+/g, ' ');
      if (!groups.has(k)) groups.set(k, { name: p.name, starts: nm.startsWith(words[0]), locs: [] });
      groups.get(k).locs.push(p);
    });
    const items = [...groups.values()].sort((x, y) => (y.starts - x.starts) || x.name.localeCompare(y.name));
    // bags by their own name / vehicle / compartment / code
    const bagHits = [];
    st().bags.forEach(b => {
      const v = vehs[b.VehicleID] || {}; if (ag && v.AgencyID !== ag) return;
      const c = comps[b.CompartmentID] || {};
      const own = [b.Name, v.Name, c.Name, (ags[v.AgencyID] || {}).Name, b.Code].join(' ').toLowerCase();
      if (!words.every(w => own.includes(w)) || !words.some(w => String(b.Name).toLowerCase().includes(w) || String(b.Code).toLowerCase().includes(w))) return;
      bagHits.push({ b, v, c });
    });
    const nameScore = h => words.filter(w => String(h.b.Name).toLowerCase().includes(w)).length;
    bagHits.sort((x, y) => (nameScore(y) - nameScore(x)) || String(x.b.Name).localeCompare(String(y.b.Name)));
    const itemHtml = items.length ? '<div class="section-title">Items</div><div class="list">' + items.slice(0, 30).map(g => {
      const tot = g.locs.reduce((n, p) => n + p.qty, 0);
      return '<div class="li static itemhit"><div class="grow"><div class="t">' + esc(g.name) + (tot > 1 ? ' <span class="qty">× ' + tot + '</span>' : '') +
        (g.locs.length > 1 ? ' <span class="muted small">· ' + g.locs.length + ' places</span>' : '') + '</div>' +
        g.locs.map(p => '<a class="loc" href="' + p.href + '">' + locLine(p) + (p.qty > 1 ? ' <b>× ' + p.qty + '</b>' : '') + ' <span class="chev">›</span></a>').join('') + '</div></div>';
    }).join('') + '</div>' + (items.length > 30 ? '<div class="small muted">Showing 30 of ' + items.length + ' items — type more to narrow it down.</div>' : '') : '';
    const bagHtml = bagHits.length ? '<div class="section-title">Bags</div><div class="list">' + bagHits.slice(0, 30).map(h => {
      const s2 = bagStatus(h.b.BagID), dr = S.drafts['bag:' + h.b.BagID];
      return '<a class="li" href="#/bag/' + h.b.BagID + '"><div class="grow"><div class="t">🎒 ' + esc(h.b.Name) + '</div><div class="s">' + esc([h.v.Name, h.c.Name, multiAg ? (ags[h.v.AgencyID] || {}).Name : ''].filter(Boolean).join(' · ')) + '</div>' +
        '<div class="s">' + (dr ? '<b>Check in progress</b>' : s2.at ? 'Checked ' + fmtDT(s2.at) + ' · ' + esc(s2.by) : 'Never checked') + '</div></div>' +
        (s2.s === 'Deficient' ? '<span class="chip bad">' + plural(s2.n, 'problem') + '</span>' : '') + '<span class="chev">›</span></a>';
    }).join('') + '</div>' : '';
    // "dive bag": the words name a bag and no item → just the bag, not every item inside it
    const bagNamed = bagHits.some(h => words.every(w => String(h.b.Name).toLowerCase().includes(w)));
    const itemNamed = items.some(g => words.every(w => g.name.toLowerCase().includes(w)));
    out.innerHTML = '<div style="margin-top:4px">' + (bagNamed && !itemNamed ? bagHtml : itemHtml + bagHtml) +
      (items.length || bagHits.length ? '' : '<div class="empty">Nothing on the rigs matches “' + esc(inp.value.trim()) + '”.</div>') + '</div>';
  };
  inp.oninput = show;
  inp.onkeydown = e => { if (e.key === 'Enter') { const a = $('#bagHits a'); if (a) location.hash = a.getAttribute('href'); } };
}

route(/^group$/, () => {
  const ags = st().agencies;
  if (ags.length === 1) { location.replace('#/agency/' + ags[0].AgencyID); return; }
  setPage('Group gear', bagFinderHtml() + '<div id="grpMain"><div class="list">' + ags.map(a => {
    const vs = st().vehicles.filter(v => v.AgencyID === a.AgencyID);
    return '<a class="li" href="#/agency/' + a.AgencyID + '"><div class="grow"><div class="t">' + esc(a.Name) + '</div><div class="s">' + plural(vs.length, 'vehicle') + '</div></div><span class="chev">›</span></a>';
  }).join('') + (ags.length ? '' : '<div class="empty">No group gear set up yet.' + (isAdmin() ? ' <a href="#/admin">Add an agency in Admin</a>.' : ' An admin needs to add it.') + '</div>') + '</div></div>', { back: '#/', refreshable: true });
  wireBagFinder(empty => { $('#grpMain').hidden = !empty; });
});

route(/^agency\/([^/]+)$/, (id) => {
  const a = st().agencies.find(x => x.AgencyID === id);
  if (!a) { location.hash = '#/group'; return; }
  const all = st().vehicles.filter(v => v.AgencyID === id);
  const vs = all.filter(v => !isBoat(v)), boats = all.filter(isBoat);
  const boatList = boats.length ? '<div class="section-title">Boats</div><div class="list">' + boats.map(v => {
    const lb = lastBoat(v.VehicleID), dr = S.drafts['boat:' + v.VehicleID];
    return '<a class="li" href="#/boat/' + v.VehicleID + '"><div class="grow"><div class="t">🚤 ' + esc(v.Name) + '</div><div class="s">' + esc(boatInfo(v)) + '</div><div class="s">' +
      (dr ? '<b>Check in progress</b>' : lb ? 'Checked ' + fmtDT(lb.at) + ' · ' + esc(lb.by) : 'Never checked') + '</div></div>' + (lb && lb.problems.length ? '<span class="chip bad">' + plural(lb.problems.length, 'problem') + '</span>' : '') + '<span class="chev">›</span></a>';
  }).join('') + '</div>' : '';
  setPage(a.Name, bagFinderHtml(id) + '<div id="grpMain">' + (boats.length && vs.length ? '<div class="section-title">Vehicles</div>' : '') + (vs.length || !boats.length ? '<div class="list">' : '<div class="list" hidden>') + vs.map(v => {
    const bags = vehBags(v.VehicleID);
    const def = bags.filter(b => bagStatus(b.BagID).s === 'Deficient').length;
    const rig = S.boot.lastChecks.rig[v.VehicleID];
    return '<a class="li" href="#/vehicle/' + v.VehicleID + '"><div class="grow"><div class="t">' + esc(v.Name) + '</div><div class="s">' + plural(bags.length, 'bag') +
      (rig ? ' · rig checked ' + fmtDate(rig.at) : '') + '</div></div>' + (def ? '<span class="chip bad">' + def + ' deficient</span>' : '') + '<span class="chev">›</span></a>';
  }).join('') + (vs.length ? '' : '<div class="empty">No vehicles yet.</div>') + '</div>' + boatList + '</div>', { back: st().agencies.length > 1 ? '#/group' : '#/', refreshable: true });
  wireBagFinder(empty => { $('#grpMain').hidden = !empty; });
});

/* ---------- vehicle → compartments → bags. A bag only counts once its contents were checked. ---------- */
const NONE_COMP = '_none';
const sameDay = (a, b) => { const x = new Date(a), y = new Date(b); return x.getFullYear() === y.getFullYear() && x.getMonth() === y.getMonth() && x.getDate() === y.getDate(); };
function rigModel(vid) {
  const key = 'rig:' + vid, d = S.drafts[key] || { lines: {}, started: new Date().toISOString() };
  const comps = vehComps(vid), bags = vehBags(vid), large = st().large.filter(l => l.VehicleID === vid);
  const known = new Set(comps.map(c => c.CompartmentID));
  const last = S.boot.lastChecks.rig[vid];
  const lastMap = {}; (last ? last.problems : []).forEach(p => { lastMap[(p.kind === 'Bag' ? 'B:' : 'L:') + p.refId] = p; });
  const bagRow = b => {
    const s = bagStatus(b.BagID), ref = 'B:' + b.BagID, line = d.lines[ref];
    const checked = !!(s.at && (s.at >= d.started || sameDay(s.at, Date.now())));
    const missing = !!(line && line.status === 'Missing');
    return { ref, kind: 'Bag', id: b.BagID, name: b.Name, qty: 1, bag: b, s, checked, missing, done: checked || missing };
  };
  const largeRow = l => { const ref = 'L:' + l.EquipID; return { ref, kind: 'Large', id: l.EquipID, name: l.Name, qty: l.Qty, done: !!d.lines[ref] }; };
  const groups = comps.map(c => ({ c, bags: bags.filter(b => b.CompartmentID === c.CompartmentID).map(bagRow), large: large.filter(l => l.CompartmentID === c.CompartmentID).map(largeRow) }));
  const lb = bags.filter(b => !known.has(b.CompartmentID)).map(bagRow), ll = large.filter(l => !known.has(l.CompartmentID)).map(largeRow);
  if (lb.length || ll.length) groups.push({ c: { CompartmentID: NONE_COMP, VehicleID: vid, Name: comps.length ? 'No compartment assigned' : 'Bags & equipment' }, bags: lb, large: ll });
  groups.forEach(g => { g.rows = g.bags.concat(g.large); g.done = g.rows.filter(r => r.done).length; });
  const all = groups.reduce((acc, g) => acc.concat(g.rows.map(r => Object.assign({ comp: g.c.Name }, r))), []);
  return { key, d, groups, all, last, lastMap, inProgress: !!S.drafts[key] };
}
const compHref = (vid, cid) => '#/comp/' + vid + '/' + (cid || NONE_COMP);

route(/^vehicle\/([^/]+)$/, (id) => {
  const v = st().vehicles.find(x => x.VehicleID === id);
  if (!v) { location.hash = '#/group'; return; }
  if (isBoat(v)) { location.replace('#/boat/' + id); return; }
  const draw = () => {
    const m = rigModel(id), d = m.d, last = m.last;
    const done = m.all.filter(r => r.done).length;
    setPage(v.Name, '<div class="small muted" style="margin:-4px 2px 10px">' + (last ? 'Last rig check ' + fmtDT(last.at) + ' · ' + esc(last.by) + (last.problems.length ? ' · ' + plural(last.problems.length, 'problem') : ' · all present') : 'No rig check yet') +
      '. Open each compartment, then open each bag and check what’s inside.</div>' +
      (last && last.problems.length ? '<div class="lastfound"><b class="h">Last rig check found</b><ul>' + last.problems.map(p => '<li><b>' + esc(p.name) + '</b> (' + esc(p.compartment || '') + '): ' + esc(p.status) + (p.note ? ' — ' + esc(p.note) : '') + '</li>').join('') + '</ul></div>' : '') +
      '<div class="list">' + m.groups.map(g => {
        const def = g.bags.filter(r => r.s.s === 'Deficient').length + g.rows.filter(r => d.lines[r.ref] && d.lines[r.ref].status !== 'Present').length;
        const full = g.rows.length && g.done === g.rows.length;
        return '<div class="li static comprow"><a class="grow" style="color:inherit;text-decoration:none" href="' + compHref(id, g.c.CompartmentID) + '"><div class="t">' + esc(g.c.Name) + '</div><div class="s">' +
          [g.bags.length && plural(g.bags.length, 'bag'), g.large.length && plural(g.large.length, 'large item')].filter(Boolean).join(' · ') + (g.rows.length ? '' : 'Nothing assigned') +
          (g.rows.length ? ' · <b>' + g.done + ' of ' + g.rows.length + ' checked</b>' : '') + '</div></a>' + (g.c.CompartmentID !== NONE_COMP ? photoLink(g.c) : '') +
          (def ? '<span class="chip bad">' + def + ' problem' + (def > 1 ? 's' : '') + '</span>' : full ? '<span class="chip good">✓</span>' : '') +
          '<a class="chev" href="' + compHref(id, g.c.CompartmentID) + '" style="text-decoration:none">›</a></div>';
      }).join('') + (m.groups.length ? '' : '<div class="empty">No compartments or bags on this vehicle yet.</div>') + '</div>' +
      (m.all.length ? '<label class="f" style="margin-top:12px"><span>Notes for this rig check (optional)</span><textarea id="ckNotes" rows="2">' + esc(d.notes || '') + '</textarea></label>' + submitBar(done, m.all.length, 'Submit rig check') : ''),
    { back: '#/agency/' + v.AgencyID, refreshable: true });
    const n = $('#ckNotes'); if (n) n.oninput = e => { const dd = draft(m.key); dd.notes = e.target.value; saveDrafts(); };
    const sb = $('#submitBtn'); if (sb) sb.onclick = () => {
      const miss = m.groups.filter(g => g.done < g.rows.length);
      if (miss.length) { toast('Not finished: ' + miss.map(g => g.c.Name + ' (' + (g.rows.length - g.done) + ')').join(', '), 'bad'); return; }
      const lines = m.all.map(r => r.kind === 'Bag'
        ? (r.missing ? { kind: 'Bag', refId: r.id, name: r.name, expected: 1, compartment: r.comp, status: 'Missing', note: d.lines[r.ref].note || '' }
          : { kind: 'Bag', refId: r.id, name: r.name, expected: 1, compartment: r.comp, status: 'Present', note: r.s.n ? 'Contents: ' + plural(r.s.n, 'problem') + ' (see bag check)' : '' })
        : { kind: 'Large', refId: r.id, name: r.name, expected: r.qty, compartment: r.comp, status: d.lines[r.ref].status, note: d.lines[r.ref].note });
      enqueue({ kind: 'inventory', type: 'Full Rig', vehicleId: id, completedAt: new Date().toISOString(), notes: d.notes || '', lines });
      dropDraft(m.key);
      const k = lines.filter(l => l.status !== 'Present').length;
      toast(k ? 'Rig check saved. ' + plural(k, 'problem') + ' — alert email will be sent.' : 'Rig check saved — everything present.');
      keepScrollRender(draw);
    };
  };
  window.scrollTo(0, 0);
  draw();
});

route(/^comp\/([^/]+)\/([^/]+)$/, (vid, cid) => {
  const v = st().vehicles.find(x => x.VehicleID === vid);
  if (!v) { location.hash = '#/group'; return; }
  const draw = () => {
    const m = rigModel(vid);
    const g = m.groups.find(x => x.c.CompartmentID === cid);
    if (!g) { location.replace('#/vehicle/' + vid); return; }
    const d = m.d;
    const ropes = bagId => st().ropes.filter(r => r.BagID === bagId).length;
    const contents = b => { const its = st().items.filter(i => i.BagID === b.BagID), h = its.filter(i => i.Kind === 'Harness').length, rp = ropes(b.BagID);
      return [its.length - h && plural(its.length - h, 'item'), rp && plural(rp, 'rope'), h && plural(h, 'harness', 'harnesses')].filter(Boolean).join(' · ') || 'Nothing listed'; };
    const names = {}; g.large.forEach(r => { names[r.ref] = r.name; });
    setPage(g.c.Name, '<div class="small muted" style="margin:-4px 2px 10px;display:flex;gap:8px;align-items:center;flex-wrap:wrap"><span>' + esc(v.Name) + '</span>' + (cid !== NONE_COMP ? photoLink(g.c) : '') + '</div>' +
      (g.bags.length ? '<div class="section-title">Bags</div><div class="small muted" style="margin:-4px 2px 8px">Open each bag and check what’s inside — a bag counts once its contents are checked.</div><div class="list">' + g.bags.map(r => {
        const dr = S.drafts['bag:' + r.id], lp = m.lastMap[r.ref];
        const state = r.missing ? '<span class="chip bad">Not here</span>' : r.checked ? (r.s.s === 'Deficient' ? '<span class="chip bad">✓ ' + plural(r.s.n, 'problem') + '</span>' : '<span class="chip good">✓ Checked</span>') : '';
        return '<div class="li static bagrow' + (r.done ? ' isdone' : '') + '" id="row-' + esc(r.ref) + '"><a class="grow" style="color:inherit;text-decoration:none" href="#/bag/' + r.id + '"><div class="t">🎒 ' + esc(r.name) + '</div><div class="s">' + esc(contents(r.bag)) + '</div><div class="s">' +
          (r.missing ? 'Marked not here' + (d.lines[r.ref].note ? ' — ' + esc(d.lines[r.ref].note) : '') : dr ? '<b>Check in progress</b>' : r.checked ? 'Contents checked ' + fmtDT(r.s.at) + ' · ' + esc(r.s.by) + (r.s.pending ? ' · waiting to upload' : '') : 'Tap to open and check contents' + (r.s.at ? ' · last ' + fmtDate(r.s.at) : '')) + '</div>' +
          (lp ? '<div class="warn-tag">⚠ Last rig check: ' + esc(lp.status) + '</div>' : '') + '</a>' + state +
          (r.checked ? '' : '<button type="button" class="btn small" data-nothere="' + esc(r.ref) + '">' + (r.missing ? 'Undo' : 'Not here') + '</button>') + '</div>';
      }).join('') + '</div>' : '') +
      (g.large.length ? '<div class="ck" style="margin-top:12px"><div class="ck-head"><span>Large equipment</span><button type="button" class="btn small" id="allLarge">All present</button></div>' +
        g.large.map(r => ckRow(r.ref, esc(r.name) + (Number(r.qty) > 1 ? ' <span class="qty">× ' + esc(r.qty) + '</span>' : ''), 'Large equipment', d.lines[r.ref], m.lastMap[r.ref])).join('') + '</div>' : '') +
      (g.rows.length ? '' : '<div class="empty card">Nothing is assigned to this compartment.</div>') +
      '<div class="submitbar"><div class="inner"><div class="grow progress"><b>' + g.done + ' of ' + g.rows.length + '</b> checked here</div><a class="btn primary" href="#/vehicle/' + vid + '">' + (g.done === g.rows.length ? 'Done — compartments' : 'Compartments') + '</a></div></div>',
    { back: '#/vehicle/' + vid, keepScroll: true });
    const dd = () => draft(m.key);
    if (g.large.length) {
      const dl = dd();
      wireChecklist(dl, names, () => { saveDrafts(); keepScrollRender(draw); }, null, m.lastMap);
      $('#allLarge').onclick = () => { g.large.forEach(r => { if (!dl.lines[r.ref]) dl.lines[r.ref] = { status: 'Present', note: '' }; }); saveDrafts(); keepScrollRender(draw); };
    }
    onClick('[data-nothere]', async (e, b) => {
      const x = dd(), ref = b.dataset.nothere;
      if (x.lines[ref]) { delete x.lines[ref]; saveDrafts(); keepScrollRender(draw); return; }
      const r = await formModal({ title: 'Bag not in this compartment', submit: 'Mark not here', fields: [{ name: 'note', label: 'Note (optional)', placeholder: 'e.g. Taken to the station for repair' }] });
      if (!r) return;
      x.lines[ref] = { status: 'Missing', note: r.note || '' }; saveDrafts(); keepScrollRender(draw);
    });
  };
  window.scrollTo(0, 0);
  draw();
});


/* ---------- boat check: inflation (every boat); fuel, oil and battery (power boats); then the equipment stored in the boat ---------- */
function boatChecks(v) {
  const c = [{ id: 'inflation', name: 'Inflation', q: 'Inflation', opts: [['OK', 'Good', 'good'], ['Low', 'Low — needs air', 'warn'], ['Damaged', 'Damaged / leaking', 'bad']] }];
  if (v.BoatType === 'Power') {
    c.push({ id: 'tires', name: 'Tire inflation', q: 'Tire inflation', opts: [['OK', 'Good', 'good'], ['Low', 'Low — needs air', 'warn'], ['Damaged', 'Flat / damaged', 'bad']] });
    c.push({ id: 'fuel', name: 'Fuel', q: 'Fuel', opts: [['OK', 'Full / enough', 'good'], ['Low', 'Needs fuel', 'warn']] });
    c.push({ id: 'oil', name: 'Oil', q: 'Oil', opts: [['OK', 'OK', 'good'], ['Low', 'Needs oil', 'warn']] });
    if (v.Battery === 'Yes') c.push({ id: 'battery', name: 'Battery', q: 'Battery', opts: [['OK', 'Charged', 'good'], ['Tender', 'On battery tender', 'good'], ['Low', 'Needs charge', 'warn']] });
  }
  return c;
}
route(/^boat\/([^/]+)$/, (id) => {
  const v = st().vehicles.find(x => x.VehicleID === id);
  if (!v) { location.hash = '#/group'; return; }
  const key = 'boat:' + id;
  const d = draft(key); d.checks = d.checks || {};
  const draw = () => {
    const checks = boatChecks(v);
    const equip = st().large.filter(l => l.VehicleID === id);
    const last = lastBoat(id);
    const lastMap = {}; (last ? last.problems : []).forEach(p => { lastMap[(p.kind === 'Check' ? 'C:' : 'L:') + p.refId] = p; });
    const names = {}; equip.forEach(l => { names['L:' + l.EquipID] = l.Name; });
    const chkDone = c => { const x = d.checks[c.id]; return x && x.v && (x.v !== 'Damaged' || (x.note || '').trim()); };
    const done = checks.filter(chkDone).length + equip.filter(l => d.lines['L:' + l.EquipID]).length;
    const total = checks.length + equip.length;
    setPage(v.Name, '<div class="small muted" style="margin:-4px 2px 10px">' + esc(boatInfo(v)) + (last ? ' · last checked ' + fmtDT(last.at) + ' by ' + esc(last.by) : ' · never checked') + '</div>' +
      (last && last.problems.length ? '<div class="lastfound"><b class="h">Last check found</b><ul>' + last.problems.map(p => '<li><b>' + esc(p.name) + '</b>: ' + esc(p.status) + (p.note ? ' — ' + esc(p.note) : '') + '</li>').join('') + '</ul><div class="small muted" style="margin-top:4px">Nothing is pre-filled — check each item again.</div></div>' : '') +
      '<div class="section-title">' + (v.BoatType === 'Power' ? 'Boat &amp; motor' : 'Boat') + '</div><div class="ck">' + checks.map(c => {
        const x = d.checks[c.id] || {}, lp = lastMap['C:' + c.id];
        return '<div class="rope" id="chk-' + c.id + '"><div class="ck-name">' + esc(c.q) + '</div>' + (lp ? '<div class="warn-tag">⚠ Last check: ' + esc(lp.status) + (lp.note ? ' — ' + esc(lp.note) : '') + '</div>' : '') +
          '<div class="q"><div class="seg" data-bchk="' + c.id + '">' + c.opts.map(o => '<button type="button" data-v="' + o[0] + '" class="' + o[2] + (x.v === o[0] ? ' on' : '') + '">' + esc(o[1]) + '</button>').join('') + '</div></div>' +
          (x.v && x.v !== 'OK' && x.v !== 'Tender' ? '<label class="f q"><span>' + (x.v === 'Damaged' ? 'Describe the damage *' : 'Note (optional)') + '</span><input type="text" data-bnote="' + c.id + '" value="' + esc(x.note || '') + '"></label>' : '') + '</div>';
      }).join('') + '</div>' +
      '<div class="section-title">Equipment in the boat</div>' +
      (equip.length ? '<div class="row" style="margin-bottom:8px"><div class="grow small muted">Tap = present · ⋯ = missing / damaged</div><button class="btn small" id="allBtn">Check all</button></div><div class="ck">' +
        equip.map(l => ckRow('L:' + l.EquipID, esc(l.Name) + (Number(l.Qty) > 1 ? ' <span class="qty">× ' + esc(l.Qty) + '</span>' : ''), l.Notes ? esc(l.Notes) : '', d.lines['L:' + l.EquipID], lastMap['L:' + l.EquipID])).join('') + '</div>'
        : '<div class="empty card">No equipment listed for this boat yet. An admin or Equipment lead adds it.</div>') +
      '<label class="f"><span>Notes for this check (optional)</span><textarea id="ckNotes" rows="2">' + esc(d.notes) + '</textarea></label>' +
      submitBar(done, total, 'Submit'), { back: '#/agency/' + v.AgencyID, keepScroll: true });
    wireChecklist(d, names, () => keepScrollRender(draw), null, lastMap);
    $$('[data-bchk] button').forEach(b => b.onclick = () => {
      const cid = b.parentElement.dataset.bchk, x = d.checks[cid] || (d.checks[cid] = {});
      x.v = x.v === b.dataset.v ? '' : b.dataset.v; if (x.v === 'OK' || x.v === 'Tender' || !x.v) x.note = '';
      saveDrafts(); keepScrollRender(draw);
      if (x.v === 'Damaged') { const n = $('[data-bnote="' + cid + '"]'); if (n) n.focus(); }
    });
    $$('[data-bnote]').forEach(el => el.oninput = () => { d.checks[el.dataset.bnote].note = el.value; saveDrafts(); const pr = $('.submitbar .progress b'); if (pr) pr.textContent = (checks.filter(chkDone).length + equip.filter(l => d.lines['L:' + l.EquipID]).length) + ' of ' + total; });
    $('#ckNotes').oninput = e => { d.notes = e.target.value; saveDrafts(); };
    const ab = $('#allBtn'); if (ab) ab.onclick = () => { equip.forEach(l => { if (!d.lines['L:' + l.EquipID]) d.lines['L:' + l.EquipID] = { status: 'Present', note: '' }; }); saveDrafts(); keepScrollRender(draw); };
    $('#submitBtn').onclick = () => {
      const missC = checks.filter(c => !chkDone(c)), missE = equip.filter(l => !d.lines['L:' + l.EquipID]);
      if (missC.length || missE.length) {
        const c0 = missC[0];
        toast(c0 && d.checks[c0.id] && d.checks[c0.id].v === 'Damaged' ? 'Describe the damage for ' + c0.name.toLowerCase() + '.' : (missC.length ? missC.map(c => c.name).join(', ') + (missE.length ? ' and ' : '') : '') + (missE.length ? plural(missE.length, 'item') : '') + ' not checked yet.', 'bad');
        const el = c0 ? $('#chk-' + c0.id) : $('#row-' + CSS.escape('L:' + missE[0].EquipID));
        if (el) { el.scrollIntoView({ block: 'center' }); el.classList.add('flash'); }
        return;
      }
      const lines = checks.map(c => {
        const x = d.checks[c.id], label = (c.opts.find(o => o[0] === x.v) || [])[1] || '';
        return { kind: 'Check', refId: c.id, name: c.name, expected: '', compartment: '', status: x.v === 'OK' || x.v === 'Tender' ? 'Present' : x.v === 'Damaged' ? 'Damaged' : 'Needs attention',
          note: x.v === 'OK' ? '' : x.v === 'Tender' ? 'On battery tender' : [x.v === 'Damaged' ? '' : label, (x.note || '').trim()].filter(Boolean).join(' — ') };
      }).concat(equip.map(l => ({ kind: 'Large', refId: l.EquipID, name: l.Name, expected: l.Qty, compartment: '', status: d.lines['L:' + l.EquipID].status, note: d.lines['L:' + l.EquipID].note })));
      enqueue({ kind: 'inventory', type: 'Boat', vehicleId: id, completedAt: new Date().toISOString(), notes: d.notes, lines });
      dropDraft(key);
      const n = lines.filter(l => l.status !== 'Present').length;
      toast(n ? 'Saved. ' + plural(n, 'problem') + ' — alert email will be sent.' : 'Saved — boat good, everything present.');
      location.hash = '#/agency/' + v.AgencyID;
    };
  };
  window.scrollTo(0, 0);
  draw();
});

/* ---------- bag check ---------- */
route(/^bag\/([^/]+)$/, (bagId, q) => {
  const bag = st().bags.find(b => b.BagID === bagId);
  if (!bag) { setPage('Bag', '<div class="empty card">This bag is not on this phone’s list. Sync and try again.</div>', { back: '#/' }); return; }
  const veh = st().vehicles.find(v => v.VehicleID === bag.VehicleID) || {};
  const comp = st().compartments.find(c => c.CompartmentID === bag.CompartmentID);
  const key = 'bag:' + bagId;
  const d = draft(key);
  const ropeTypes = settings().useTypes || [];
  let highlight = q && q.rope;
  const draw = () => {
    const items = st().items.filter(i => i.BagID === bagId);
    const ropes = st().ropes.filter(r => r.BagID === bagId);
    const last = S.boot.lastChecks.bag[bagId];
    const lastMap = {}; (last ? last.problems : []).forEach(p => { lastMap[p.refId] = p; });
    const damagedRopes = ropes.filter(r => r.Status === 'Damaged - Review');
    const names = {}; items.forEach(i => { names[i.ItemID] = i.Name; });
    const ropeDone = r => { const x = d.ropes[r.RopeID]; return x && x.present && (x.present === 'Missing' || (x.used && x.damage)); };
    const done = items.filter(i => d.lines[i.ItemID]).length + ropes.filter(ropeDone).length;
    const lastBox = (last && last.problems.length) || damagedRopes.length;
    setPage(bag.Name, '<div class="small muted" style="margin:-4px 2px 10px">' + esc(veh.Name || '') + (comp ? ' · ' + esc(comp.Name) : '') + (last ? ' · last checked ' + fmtDT(last.at) + ' by ' + esc(last.by) : ' · never checked') + '</div>' +
      (lastBox ? '<div class="lastfound"><b class="h">Last check found</b><ul>' +
        (last ? last.problems.filter(p => p.kind !== 'Rope').map(p => '<li><b>' + esc(p.name) + '</b>: ' + esc(p.status) + (p.note ? ' — ' + esc(p.note) : '') + '</li>').join('') : '') +
        damagedRopes.map(r => '<li><b>Rope ' + esc(r.Name) + '</b>: damaged — ' + esc(r.DamageNotes || 'see notes') + '</li>').join('') +
        (last ? last.problems.filter(p => p.kind === 'Rope' && !damagedRopes.some(r => r.RopeID === p.refId)).map(p => '<li><b>Rope ' + esc(p.name) + '</b>: ' + esc(p.status) + (p.note ? ' — ' + esc(p.note) : '') + '</li>').join('') : '') +
        '</ul><div class="small muted" style="margin-top:4px">Nothing is pre-filled — check each item again.</div></div>' : '') +
      (items.length ? '<div class="row" style="margin-bottom:8px"><div class="grow small muted">Tap = present · ⋯ = missing / damaged</div><button class="btn small" id="allBtn">Check all</button></div>' +
        '<div class="ck">' + items.map(i => ckRow(i.ItemID, (i.Kind === 'Harness' ? '🧗 ' : '') + esc(i.Name) + (Number(i.Qty) > 1 ? ' <span class="qty">× ' + esc(i.Qty) + '</span>' : ''), i.Kind === 'Harness' && typeof harnessInfo === 'function' ? esc(harnessInfo(i)) : (i.Kind === 'Harness' ? esc([i.HarnessType && 'Class ' + i.HarnessType, i.Brand, i.Model, i.Serial && 'SN ' + i.Serial, i.MfgDate && 'MFG ' + fmtDate(i.MfgDate)].filter(Boolean).join(' · ')) : ''), d.lines[i.ItemID], lastMap[i.ItemID])).join('') + '</div>' : (ropes.length ? '' : '<div class="empty card">No equipment listed for this bag yet.</div>')) +
      (ropes.length ? '<div class="section-title">Ropes</div><div class="ck">' + ropes.map(r => ropeCard(r, d.ropes[r.RopeID] || {}, ropeTypes, lastMap[r.RopeID])).join('') + '</div>' : '') +
      '<label class="f"><span>Notes for this check (optional)</span><textarea id="ckNotes" rows="2">' + esc(d.notes) + '</textarea></label>' +
      submitBar(done, items.length + ropes.length, 'Submit'), { back: compHref(bag.VehicleID, comp ? comp.CompartmentID : ''), keepScroll: true });
    wireChecklist(d, names, () => keepScrollRender(draw), null, lastMap);
    wireRopes(d, () => keepScrollRender(draw));
    $('#ckNotes').oninput = e => { d.notes = e.target.value; saveDrafts(); };
    const ab = $('#allBtn'); if (ab) ab.onclick = () => { items.forEach(i => { if (!d.lines[i.ItemID]) d.lines[i.ItemID] = { status: 'Present', note: '' }; }); saveDrafts(); keepScrollRender(draw); };
    if (highlight) { const el = $('#rope-' + highlight); if (el) { el.scrollIntoView({ block: 'center' }); el.classList.add('flash'); } highlight = ''; }
    $('#submitBtn').onclick = () => {
      const missI = items.filter(i => !d.lines[i.ItemID]);
      const missR = ropes.filter(r => !ropeDone(r));
      if (missI.length || missR.length) {
        toast((missI.length ? plural(missI.length, 'item') : '') + (missI.length && missR.length ? ' and ' : '') + (missR.length ? plural(missR.length, 'rope') : '') + ' not finished.', 'bad');
        const el = missI.length ? $('#row-' + missI[0].ItemID) : $('#rope-' + missR[0].RopeID);
        if (el) { el.scrollIntoView({ block: 'center' }); el.classList.add('flash'); }
        return;
      }
      const bad = ropes.find(r => { const x = d.ropes[r.RopeID]; return x.present === 'Present' && x.damage === 'Yes' && !x.damageDesc; });
      if (bad) { toast('Describe the damage on rope ' + bad.Name + '.', 'bad'); const el = $('#rope-' + bad.RopeID); if (el) el.scrollIntoView({ block: 'center' }); return; }
      const lines = items.map(i => ({ kind: 'Item', refId: i.ItemID, name: i.Name, expected: i.Qty, status: d.lines[i.ItemID].status, note: d.lines[i.ItemID].note, compartment: comp ? comp.Name : '' }))
        .concat(ropes.map(r => { const x = d.ropes[r.RopeID]; return { kind: 'Rope', refId: r.RopeID, name: r.Name, status: x.present === 'Missing' ? 'Missing' : (x.damage === 'Yes' ? 'Damaged' : 'Present'), note: x.present === 'Missing' ? (x.note || '') : (x.damage === 'Yes' ? x.damageDesc : ''), compartment: comp ? comp.Name : '' }; }));
      const ropeOps = ropes.filter(r => d.ropes[r.RopeID].present === 'Present').map(r => {
        const x = d.ropes[r.RopeID];
        return { ropeId: r.RopeID, usedSinceLast: x.used, dateUsed: x.dateUsed || '', useType: x.useType || '', damage: x.damage, damageDesc: x.damageDesc || '' };
      });
      enqueue({ kind: 'inventory', type: 'Bag', bagId, vehicleId: bag.VehicleID, completedAt: new Date().toISOString(), notes: d.notes, lines, ropes: ropeOps });
      dropDraft(key);
      const n = lines.filter(l => l.status !== 'Present').length;
      toast(n ? 'Saved. ' + plural(n, 'problem') + ' — alert email will be sent.' : 'Saved — everything present.');
      location.hash = compHref(bag.VehicleID, comp ? comp.CompartmentID : '');
    };
  };
  window.scrollTo(0, 0);
  draw();
});

function ropeCard(r, x, useTypes, lastProb) {
  const seg = (field, opts) => '<div class="seg" data-rope="' + r.RopeID + '" data-field="' + field + '">' + opts.map(o => '<button type="button" data-v="' + esc(o[0]) + '" class="' + (o[2] || '') + (x[field] === o[0] ? ' on' : '') + '">' + esc(o[1]) + '</button>').join('') + '</div>';
  const info = [r.Type, r.Length && r.Length + (/\d$/.test(r.Length) ? ' ft' : ''), r.Color, r.Serial && 'SN ' + r.Serial, r.LotNo && 'lot ' + r.LotNo, r.MfgDate && 'MFG ' + fmtDate(r.MfgDate), r.InServiceDate && 'in service ' + fmtDate(r.InServiceDate)].filter(Boolean).map(esc).join(' · ');
  return '<div class="rope" id="rope-' + r.RopeID + '"><div class="row"><div class="grow"><div class="ck-name">🪢 ' + esc(r.Name) + '</div><div class="ck-sub">' + info + '</div></div>' + (r.Status !== 'In Service' ? chip(r.Status) : '') + '</div>' +
    (r.Status === 'Damaged - Review' && r.DamageNotes ? '<div class="damage-note">⚠ Damage reported: ' + esc(r.DamageNotes) + '</div>' : '') +
    (lastProb && lastProb.status === 'Missing' ? '<div class="warn-tag">⚠ Last check: Missing' + (lastProb.note ? ' — ' + esc(lastProb.note) : '') + '</div>' : '') +
    '<div class="q"><span>Rope is…</span>' + seg('present', [['Present', 'Present', 'good'], ['Missing', 'Missing', 'bad']]) + '</div>' +
    (x.present === 'Missing' ? '<label class="f q"><span>Note</span><input type="text" data-rope="' + r.RopeID + '" data-input="note" value="' + esc(x.note || '') + '"></label>' : '') +
    (x.present === 'Present' ? '<div class="q"><span>Used since last inspection?</span>' + seg('used', [['No', 'No'], ['Yes', 'Yes']]) + '</div>' +
      (x.used === 'Yes' ? '<div class="row q"><label class="f grow" style="margin:0"><span>Date used</span><input type="date" data-rope="' + r.RopeID + '" data-input="dateUsed" value="' + esc(x.dateUsed || '') + '" max="' + todayISO() + '"></label>' +
        '<label class="f grow" style="margin:0"><span>Type of use</span><select data-rope="' + r.RopeID + '" data-input="useType"><option value="">— choose —</option>' + useTypes.map(t => '<option' + (x.useType === t ? ' selected' : '') + '>' + esc(t) + '</option>').join('') + '</select></label></div>' : '') +
      '<div class="q"><span>Any damage?</span>' + seg('damage', [['No', 'No', 'good'], ['Yes', 'Yes', 'warn']]) + '</div>' +
      (x.damage === 'Yes' ? '<label class="f q"><span>Describe the damage *</span><textarea rows="2" data-rope="' + r.RopeID + '" data-input="damageDesc" placeholder="Where on the rope, what it looks like">' + esc(x.damageDesc || '') + '</textarea><div class="help">The rope will be flagged <b>Damaged – Review</b> for an admin.</div></label>' : '') : '') +
    '</div>';
}

function wireRopes(d, rerender) {
  $$('.seg[data-rope] button').forEach(b => b.onclick = () => {
    const seg = b.parentElement; const id = seg.dataset.rope; const f = seg.dataset.field;
    const x = d.ropes[id] || (d.ropes[id] = {});
    x[f] = b.dataset.v;
    if (f === 'used' && x.used === 'Yes' && !x.dateUsed) x.dateUsed = todayISO();
    saveDrafts(); rerender();
  });
  $$('[data-input][data-rope]').forEach(el => {
    const h = () => { const x = d.ropes[el.dataset.rope] || (d.ropes[el.dataset.rope] = {}); x[el.dataset.input] = el.value; saveDrafts(); };
    el.addEventListener('input', h); el.addEventListener('change', h);
  });
}

/* Old full-rig-check links now go to the vehicle's compartment list. */
route(/^rig\/([^/]+)$/, (vid) => { location.replace('#/vehicle/' + vid); });

/* =====================================================================
 *  Scan labels
 * ===================================================================== */
function resolveCode(text) {
  const m = String(text || '').toUpperCase().match(/\b([BR])-([0-9A-F]{10})\b/);
  if (!m) return null;
  const code = m[1] + '-' + m[2];
  if (m[1] === 'B') { const b = st().bags.find(x => String(x.Code).toUpperCase() === code); return b ? '#/bag/' + b.BagID : 'unknown'; }
  const r = st().ropes.find(x => String(x.Code).toUpperCase() === code);
  return r ? '#/bag/' + r.BagID + '?rope=' + r.RopeID : 'unknown';
}

function loadScript(src) {
  return new Promise((res, rej) => { const s = document.createElement('script'); s.src = src; s.onload = res; s.onerror = () => rej(new Error('Could not load ' + src)); document.head.appendChild(s); });
}

route(/^scan(?:\/(.+))?$/, async (code) => {
  if (code) {
    const to = resolveCode(code);
    if (to && to !== 'unknown') { location.replace(to); return; }
    toast(to === 'unknown' ? 'That label isn’t on this phone’s list. Sync and try again.' : 'Not a bag or rope label.', 'bad');
  }
  setPage('Scan a label', '<div class="scanbox" id="scanbox"><video id="vid" playsinline muted></video><div class="frame"></div><button class="btn small torch" id="torch" hidden>🔦</button></div>' +
    '<div class="center small muted" id="scanMsg">Starting camera…</div>' +
    '<form class="card" id="codeForm" style="margin-top:12px"><label class="f"><span>Or type the code under the barcode</span><input name="code" type="text" placeholder="B-1EADE131C9" autocapitalize="characters" autocomplete="off"></label><button class="btn block">Open</button></form>', { back: st().agencies.length > 1 ? '#/group' : st().agencies.length ? '#/agency/' + st().agencies[0].AgencyID : '#/' });
  $('#codeForm').onsubmit = e => {
    e.preventDefault();
    const c = e.target.code.value.trim().toUpperCase();
    const to = [c, 'B-' + c, 'R-' + c].map(resolveCode).find(x => x && x !== 'unknown');
    if (to) location.hash = to; else toast('No bag or rope with that code.', 'bad');
  };
  let stream = null, stopped = false, timer = null;
  S.cleanup = () => { stopped = true; clearTimeout(timer); if (stream) stream.getTracks().forEach(t => t.stop()); };
  const msg = t => { const m = $('#scanMsg'); if (m) m.textContent = t; };
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) { msg('This browser can’t use the camera here. Type the code instead.'); return; }
  try {
    stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 } }, audio: false });
  } catch (e) { msg('Camera not available (' + (e.name === 'NotAllowedError' ? 'permission denied' : e.message) + '). Type the code instead.'); return; }
  if (stopped) { stream.getTracks().forEach(t => t.stop()); return; }
  const video = $('#vid'); video.srcObject = stream; await video.play().catch(() => {});
  const track = stream.getVideoTracks()[0];
  try {
    const caps = track.getCapabilities ? track.getCapabilities() : {};
    if (caps.torch) { const tb = $('#torch'); tb.hidden = false; let on = false; tb.onclick = () => { on = !on; track.applyConstraints({ advanced: [{ torch: on }] }).catch(() => {}); }; }
  } catch (e) { /* no torch */ }
  let detector = null;
  if ('BarcodeDetector' in window) { try { const f = await window.BarcodeDetector.getSupportedFormats(); if (f.includes('qr_code')) detector = new window.BarcodeDetector({ formats: ['qr_code'] }); } catch (e) { /* fall back */ } }
  if (!detector && !window.jsQR) { try { await loadScript('vendor/jsQR.js'); } catch (e) { msg('Scanner could not load. Type the code instead.'); return; } }
  msg('Point the camera at a bag or rope label.');
  const canvas = document.createElement('canvas'); const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const found = text => {
    const to = resolveCode(text);
    if (to && to !== 'unknown') { if (navigator.vibrate) navigator.vibrate(60); S.cleanup(); location.hash = to; return true; }
    msg(to === 'unknown' ? 'That label isn’t on this phone’s list — sync and try again.' : 'That QR code isn’t a bag or rope label.');
    return false;
  };
  const tick = async () => {
    if (stopped) return;
    if (video.readyState >= 2 && video.videoWidth) {
      try {
        if (detector) { const codes = await detector.detect(video); if (codes.length && found(codes[0].rawValue)) return; }
        else {
          const w = Math.min(video.videoWidth, 720), h = Math.round(video.videoHeight * w / video.videoWidth);
          canvas.width = w; canvas.height = h; ctx.drawImage(video, 0, 0, w, h);
          const r = window.jsQR(ctx.getImageData(0, 0, w, h).data, w, h, { inversionAttempts: 'dontInvert' });
          if (r && r.data && found(r.data)) return;
        }
      } catch (e) { /* keep trying */ }
    }
    timer = setTimeout(tick, 180);
  };
  tick();
});

/* =====================================================================
 *  Share / install, connection help
 * ===================================================================== */
function appBase() { return location.origin + location.pathname.replace(/index\.html$/, ''); }
function qrSvg(text, cell = 4, margin = 2) { const q = qrcode(0, 'M'); q.addData(text); q.make(); return q.createSvgTag({ cellSize: cell, margin: margin * cell, scalable: true }); }

route(/^share$/, (q) => {
  const url = CFG.SHARE_URL || appBase();
  const ios = /iphone|ipad|ipod/i.test(navigator.userAgent);
  let tab = q.tab || (ios ? 'ios' : 'android');
  const draw = () => {
    setPage('Share app', '<div class="card center"><div class="qrbig">' + qrSvg(url) + '</div><div class="small" style="word-break:break-all">' + esc(url) + '</div>' +
      '<div class="btns" style="margin-top:10px">' + (navigator.share ? '<button class="btn primary" id="shareBtn">Share link</button>' : '') + '<button class="btn" id="copyBtn">Copy link</button></div>' +
      '<p class="small muted">Let them scan this with their phone camera. Give them the security code separately' + (isAdmin() ? ' (Admin → Settings)' : ' (ask an admin)') + '.</p></div>' +
      '<div class="tabs"><button data-t="ios" class="' + (tab === 'ios' ? 'on' : '') + '">iPhone</button><button data-t="android" class="' + (tab === 'android' ? 'on' : '') + '">Android</button></div>' +
      '<div class="card">' + (tab === 'ios' ? '<ol class="steps"><li>Open the link in <b>Safari</b>.</li><li>Tap the <b>Share</b> button (square with arrow).</li><li>Scroll down, tap <b>Add to Home Screen</b> → <b>Add</b>.</li><li>Open the app from the new home-screen icon and sign in <b>while you have signal</b>.</li><li>Leave it open until the top line shows <b>✅ Downloaded</b> — everything is then saved for no-signal use. Always use the home-screen icon; iPhone keeps a separate copy for Safari.</li></ol>'
        : '<ol class="steps"><li>Open the link in <b>Chrome</b>.</li><li>Tap <b>⋮</b> (top right).</li><li>Tap <b>Install app</b> or <b>Add to Home screen</b> → <b>Install</b>.</li><li>Open the app from the new icon and sign in <b>while you have signal</b>.</li><li>Leave it open until the top line shows <b>✅ Downloaded</b>.</li></ol>') +
      '<p class="small muted">After the first sign-in, inventories work with no signal and upload by themselves later.</p></div>', { back: S.token ? '#/' : '#/login' });
    onClick('[data-t]', (e, b) => { tab = b.dataset.t; draw(); });
    const sb = $('#shareBtn'); if (sb) sb.onclick = () => navigator.share({ title: settings().appName, text: 'Install the ' + settings().appName + ' app:', url }).catch(() => {});
    $('#copyBtn').onclick = () => { (navigator.clipboard ? navigator.clipboard.writeText(url) : Promise.reject()).then(() => toast('Link copied.')).catch(() => prompt('Copy this link:', url)); };
  };
  draw();
}, true);

route(/^help$/, () => {
  setPage('Connection help', '<div class="card"><p style="margin-top:0">“Could not reach the server” almost always means a deployment setting, not your signal. Tap the button to test.</p>' +
    '<div class="small muted" style="word-break:break-all;margin-bottom:10px">Server address in config.js: <b>' + esc(CFG.API_URL || '(empty)') + '</b></div><button class="btn primary block" id="testBtn">Test the server</button><div id="testOut" style="margin-top:12px"></div></div>' +
    '<div class="card small"><b>Checklist</b><ol class="steps"><li>Deploy → Manage deployments → ✏️: <b>Execute as: Me</b>, <b>Who has access: Anyone</b>.</li><li>After pasting a new Code.gs, run <b>setup</b> in the editor and allow the prompts.</li><li>Saving isn’t publishing: Manage deployments → ✏️ → Version <b>New version</b> → Deploy.</li><li>Code.gs must contain only this app’s code (select all → delete → paste).</li><li>The address must end in <b>/exec</b> (not /dev, not the editor link).</li><li>Some department Wi-Fi blocks script.google.com — try cellular.</li></ol></div>', { back: S.token ? '#/account' : '#/login' });
  $('#testBtn').onclick = async () => {
    const out = $('#testOut'); out.innerHTML = '<div class="muted">Testing…</div>';
    const say = (ok, t) => { out.innerHTML = '<div class="' + (ok ? 'ok-msg' : 'err-msg') + '">' + t + '</div>'; };
    if (!CFG.API_URL || /XXXXXXXX/.test(CFG.API_URL)) return say(false, 'config.js still has the placeholder address. Paste your Web app URL (ends in /exec) into config.js and re-upload the app.');
    if (/\/dev(\?|$)/.test(CFG.API_URL)) return say(false, 'The address ends in /dev. Use the <b>/exec</b> Web app URL from Deploy → Manage deployments.');
    if (!/\/exec(\?|$)/.test(CFG.API_URL)) return say(false, 'The address should end in <b>/exec</b>. Copy the Web app URL from Deploy → Manage deployments.');
    if (navigator.onLine === false) return say(false, 'This phone is offline. Try again with signal.');
    try {
      const res = await fetch(CFG.API_URL, { redirect: 'follow' });
      const text = await res.text();
      let j = null; try { j = JSON.parse(text); } catch (e) { /* not json */ }
      if (j && j.ok && /Dive Team Inventory API/.test(j.service || '')) {
        try { await api('ping'); say(true, 'The server answered correctly (version ' + esc(j.version) + '). If sign-in still fails, check your email and password.'); }
        catch (e) { say(false, 'GET works but POST failed: ' + esc(e.message) + '. Re-deploy as a <b>New version</b>.'); }
      } else if (j && j.ok) say(false, 'That address belongs to a different Apps Script app (' + esc(j.service || 'unknown') + '). Paste this app’s Code.gs, or fix config.js.');
      else if (/accounts\.google\.com|Sign in/i.test(text)) say(false, '<b>Who has access</b> is not set to <b>Anyone</b>. Deploy → Manage deployments → ✏️ → Who has access: Anyone → Deploy.');
      else if (/Authorization is required|authorization/i.test(text)) say(false, 'The script needs permission. In the Apps Script editor run <b>setup</b> and approve the prompts, then deploy a New version.');
      else say(false, 'The server returned an error page. Make sure Code.gs was pasted once (not twice), saved, and deployed as a New version.');
    } catch (e) {
      say(false, 'No usable answer (' + esc(e.message) + '). Most often <b>Who has access</b> is not <b>Anyone</b>, the newest permissions were not approved (run setup), or this network blocks script.google.com — try cellular.');
    }
  };
}, true);

/* =====================================================================
 *  Start
 * ===================================================================== */
/* Print a block of HTML. The content stays in place until the user leaves the page: phones (iPhone especially) fire
 * "afterprint" before the print preview has drawn, so clearing it then gave a blank page. Called straight from the tap. */
function printHtml(html) {
  const root = $('#printRoot');
  root.innerHTML = html;
  document.body.classList.add('printing');
  try { window.print(); } catch (e) { toast('This device can’t print from the app. Use Share → Print, or open the app in the browser.', 'bad'); }
}
window.addEventListener('hashchange', () => { if (document.body.classList.contains('printing')) { document.body.classList.remove('printing'); $('#printRoot').innerHTML = ''; } });
window.addEventListener('hashchange', render);
window.addEventListener('online', () => { updatePill(); syncNow(); });
window.addEventListener('offline', updatePill);
$('#syncPill').addEventListener('click', () => {
  if (!S.token) return;
  if (S.syncError) toast(S.syncError, 'bad');
  else if (!navigator.onLine) toast(S.queue.length ? plural(S.queue.length, 'change') + ' will upload when you have signal.' : 'Offline — you can keep checking gear.');
  syncNow();
});
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') syncNow(); });
setInterval(() => { if (S.queue.length && navigator.onLine) syncNow(); }, 60000);

if ('serviceWorker' in navigator && (location.protocol === 'https:' || /^localhost$|^127\./.test(location.hostname))) {
  const hadController = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.register('sw.js').then(reg => { if (navigator.onLine) reg.update().catch(() => {}); }).catch(() => {});
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (hadController) toast('App updated — the newest version is saved on this phone.'); });
}

document.addEventListener('DOMContentLoaded', () => {
  if (S.boot) { $('#appName').textContent = settings().appName; document.title = settings().appName; }
  updatePill();
  render().then(() => { if (S.token) syncNow(); });
});


/* ---------- evaluator / lead categories ---------- */
const leadCats = () => (S.boot && S.boot.leadCats) || [];
const cylLeadCat = () => leadCats().find(c => c.kind === 'Cylinders');
/** Mirrors the server: listed evaluators only; if nobody is listed, anyone for cylinders and any admin otherwise. */
function canLead(catName) {
  if (!catName) return isAdmin();
  const lc = String(catName).toLowerCase();
  const list = ((S.boot && S.boot.evaluators) || []).filter(e => (e.cats || []).some(c => c.toLowerCase() === lc));
  if (!list.length) { const cat = leadCats().find(c => c.name.toLowerCase() === lc); return cat && cat.kind === 'Cylinders' ? true : isAdmin(); }
  return list.some(e => e.email === me().email);
}
const canLogCyl = () => { const c = cylLeadCat(); return c ? canLead(c.name) : true; };
