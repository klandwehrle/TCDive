/* Dive Team Inventory — admin, reports and labels */
'use strict';

/* Where each table lives in the phone's copy, so a save shows right away (the full refresh then runs in the background). */
const LOCAL_TABLES = { Agencies: ['structure', 'agencies'], Vehicles: ['structure', 'vehicles'], Compartments: ['structure', 'compartments'], Bags: ['structure', 'bags'],
  Items: ['structure', 'items'], LargeEquipment: ['structure', 'large'], Ropes: ['structure', 'ropes'], Specialties: [null, 'specialties'], GearTypes: [null, 'gearTypes'] };
const LOCAL_ID = { Agencies: 'AgencyID', Vehicles: 'VehicleID', Compartments: 'CompartmentID', Bags: 'BagID', Items: 'ItemID', LargeEquipment: 'EquipID', Ropes: 'RopeID', Specialties: 'SpecialtyID', GearTypes: 'TypeID' };
function localList(table) {
  const at = LOCAL_TABLES[table]; if (!at || !S.boot) return null;
  const home = at[0] ? (S.boot[at[0]] = S.boot[at[0]] || {}) : S.boot;
  return (home[at[1]] = home[at[1]] || []);
}
function mergeLocal(table, rec) {
  const list = localList(table), idf = LOCAL_ID[table];
  if (!list || !rec || !rec[idf]) return false;
  const i = list.findIndex(x => x[idf] === rec[idf]);
  if (String(rec.Active) === 'No') { if (i >= 0) list.splice(i, 1); }
  else if (i >= 0) list[i] = Object.assign({}, list[i], rec); else list.push(rec);
  list.sort((a, b) => (Number(a.Order) || 0) - (Number(b.Order) || 0));
  if (rec.Brand && typeof addToCatalog === 'function') addToCatalog(rec.Brand, rec.Model, rec.Kind === 'Harness' ? 'Harness' : rec.Name);
  saveBoot();
  return true;
}
let bgRefreshing = null;
/** Full refresh without making anyone wait; redraws the page afterwards if nothing is open on it. */
function bgRefresh() {
  const h = location.hash;
  if (!bgRefreshing) bgRefreshing = refreshBoot(false).catch(() => {}).finally(() => { bgRefreshing = null; });
  bgRefreshing.then(() => { if (location.hash === h && !$('#modalRoot .modal')) keepScrollRender(render); });
}
async function adminCall(action, data, okMsg, opts) {
  try {
    const r = await api(action, data);
    if (okMsg) toast(okMsg);
    if (opts && opts.background) bgRefresh(); else await refreshBoot(false);
    return r;
  } catch (e) {
    toast(e.message, 'bad');
    throw e;
  }
}
function needOnline() {
  if (navigator.onLine === false) { toast('Admin changes need a connection.', 'bad'); return false; }
  return true;
}
function adminGuard() {
  if (!isAdmin()) { setPage('Admin', '<div class="err-msg">Admins only.</div><a class="btn block" href="#/">Home</a>'); return false; }
  return true;
}
/** Admins, plus anyone listed in the Equipment category (Admin → Evaluators), can manage group gear. */
function isEquipLead() {
  if (isAdmin()) return true;
  const c = leadCats().find(x => x.kind === 'Equipment'); if (!c) return false;
  return ((S.boot && S.boot.evaluators) || []).some(e => e.email === me().email && (e.cats || []).some(n => n.toLowerCase() === c.name.toLowerCase()));
}
function gearGuard() {
  if (!isEquipLead()) { setPage('Group gear', '<div class="err-msg">Only admins and Equipment leads can change group gear.</div><a class="btn block" href="#/">Home</a>'); return false; }
  return true;
}
const agencyOpts = () => st().agencies.map(a => [a.AgencyID, a.Name]);
const vehicleOpts = () => st().vehicles.map(v => {
  const a = st().agencies.find(x => x.AgencyID === v.AgencyID);
  return [v.VehicleID, (isBoat(v) ? '🚤 ' : '') + v.Name + (a && st().agencies.length > 1 ? ' (' + a.Name + ')' : '')];
});
const compOpts = vid => [['', '— no compartment —']].concat(vehComps(vid).map(c => [c.CompartmentID, c.Name]));

/* ---------- Reordering: drag handle + up/down arrows ----------
 * A list is reorderable when its container has data-sort-table="<Table>" and each row holds orderBtns(table, id).
 * Moves show instantly; the new order is saved in the background (batched), with no page reload. */
function orderBtns(table, id) {
  return '<span class="ordctl" data-otable="' + table + '" data-oid="' + esc(id) + '"><span class="drag" title="Drag to move" aria-label="Drag to move">⠿</span>' +
    '<button type="button" class="iconbtn" data-move="-1" aria-label="Move up">↑</button><button type="button" class="iconbtn" data-move="1" aria-label="Move down">↓</button></span>';
}
function wireOrder() { /* handled globally below */ }

const sortRows = (container, table) => Array.from(container.children).filter(ch => ch.querySelector(':scope .ordctl[data-otable="' + table + '"]') && !ch.matches('.ordctl'));
function sortCtx(el) {
  const ctl = el.closest('.ordctl'); if (!ctl) return null;
  const table = ctl.dataset.otable;
  const container = ctl.closest('[data-sort-table="' + table + '"]'); if (!container) return null;
  const row = sortRows(container, table).find(r => r.contains(ctl));
  return row ? { table, container, row } : null;
}

function reorderLocal(table, ids) {
  const arr = { Vehicles: st().vehicles, Compartments: st().compartments, Items: st().items, Specialties: S.boot.specialties, GearTypes: S.boot.gearTypes }[table];
  const idf = { Vehicles: 'VehicleID', Compartments: 'CompartmentID', Items: 'ItemID', Specialties: 'SpecialtyID', GearTypes: 'TypeID' }[table];
  if (!arr) return;
  const pos = {}; ids.forEach((id, i) => { pos[id] = i + 1; });
  arr.forEach(r => { if (pos[r[idf]]) r.Order = pos[r[idf]]; });
  arr.sort((a, b) => (Number(a.Order) || 999) - (Number(b.Order) || 999));
  if (table === 'GearTypes') [S.boot.myGear, S.memberView && S.memberView.gear].filter(Boolean).forEach(list => {
    list.forEach(g => { if (pos[g.TypeID]) g.Order = pos[g.TypeID]; });
    list.sort((a, b) => (Number(a.Order) || 999) - (Number(b.Order) || 999));
  });
  saveBoot();
}

const ORD = { pending: new Map(), timer: null, saving: false };
function ordStatus(text, kind) {
  let el = $('#ordStatus');
  if (!el) { el = document.createElement('div'); el.id = 'ordStatus'; document.body.appendChild(el); }
  el.textContent = text; el.className = 'show ' + (kind || '');
  clearTimeout(el._t); if (kind !== 'busy') el._t = setTimeout(() => { el.className = ''; }, 1800);
}
function queueOrderSave(table, ids) {
  ORD.pending.set(table + ':' + ids.slice().sort().join(','), { table, ids });
  ordStatus('Order changed — saving…', 'busy');
  clearTimeout(ORD.timer); ORD.timer = setTimeout(flushOrder, 900);
}
async function flushOrder() {
  if (ORD.saving) { ORD.timer = setTimeout(flushOrder, 500); return; }
  const jobs = Array.from(ORD.pending.values()); ORD.pending.clear();
  if (!jobs.length) return;
  ORD.saving = true;
  try {
    for (const j of jobs) await api('reorder', { table: j.table, ids: j.ids });
    if (!ORD.pending.size) ordStatus('✓ Order saved');
  } catch (e) {
    ordStatus('Order not saved: ' + e.message, 'bad');
    try { await refreshBoot(false); } catch (x) { /* offline */ }
    render();
  } finally { ORD.saving = false; }
}
window.addEventListener('pagehide', () => { if (ORD.pending.size) flushOrder(); });

function commitOrder(c) {
  const ids = sortRows(c.container, c.table).map(r => r.querySelector(':scope .ordctl[data-otable="' + c.table + '"]').dataset.oid);
  reorderLocal(c.table, ids);
  queueOrderSave(c.table, ids);
  c.row.classList.remove('moved'); void c.row.offsetWidth; c.row.classList.add('moved');
}

document.addEventListener('click', e => {
  const b = e.target.closest('.ordctl [data-move]'); if (!b) return;
  e.preventDefault(); e.stopPropagation();
  const c = sortCtx(b); if (!c) return;
  if (!needOnline()) return;
  const rows = sortRows(c.container, c.table), i = rows.indexOf(c.row), j = i + Number(b.dataset.move);
  if (j < 0 || j >= rows.length) return;
  if (j < i) c.container.insertBefore(c.row, rows[j]); else rows[j].after(c.row);
  commitOrder(c);
}, true);

document.addEventListener('pointerdown', e => {
  const h = e.target.closest('.ordctl .drag'); if (!h || (e.pointerType === 'mouse' && e.button !== 0)) return;
  const c = sortCtx(h); if (!c) return;
  if (!needOnline()) return;
  e.preventDefault();
  const start = sortRows(c.container, c.table).indexOf(c.row);
  let y = e.clientY, raf = 0;
  c.row.classList.add('dragging'); document.body.classList.add('sorting');
  try { h.setPointerCapture(e.pointerId); } catch (x) { /* ok */ }
  // Move the OTHER rows around the dragged one, so the dragged row never leaves the page (that would end the drag).
  const place = () => {
    const rows = sortRows(c.container, c.table), cur = rows.indexOf(c.row);
    const others = rows.filter(r => r !== c.row);
    let target = others.findIndex(r => { const b = r.getBoundingClientRect(); return y < b.top + b.height / 2; });
    if (target < 0) target = others.length;
    if (target < cur) c.row.after(...rows.slice(target, cur));
    else if (target > cur) c.row.before(...rows.slice(cur + 1, target + 1));
  };
  let moved = false;
  const tick = () => { // scroll the page when dragging near the top or bottom edge
    const edge = 80, sp = !moved ? 0 : y < edge ? -(edge - y) / 4 : y > innerHeight - edge ? (y - (innerHeight - edge)) / 4 : 0;
    if (sp) { window.scrollBy(0, sp); place(); }
    raf = requestAnimationFrame(tick);
  };
  raf = requestAnimationFrame(tick);
  const y0 = y;
  const move = ev => { if (ev.pointerId !== e.pointerId) return; y = ev.clientY; if (Math.abs(y - y0) > 6) moved = true; place(); ev.preventDefault(); };
  const up = ev => {
    if (ev.pointerId !== e.pointerId) return;
    cancelAnimationFrame(raf);
    window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); window.removeEventListener('pointercancel', up);
    c.row.classList.remove('dragging'); document.body.classList.remove('sorting');
    if (sortRows(c.container, c.table).indexOf(c.row) !== start) commitOrder(c);
  };
  window.addEventListener('pointermove', move, { passive: false }); window.addEventListener('pointerup', up); window.addEventListener('pointercancel', up);
});

async function saveRec(table, rec, msg) {
  if (!needOnline()) return null;
  try {
    const r = await adminCall('save', { table, rec }, msg || 'Saved.', { background: !!LOCAL_TABLES[table] });
    if (LOCAL_TABLES[table]) mergeLocal(table, r.rec);
    return r.rec;
  } catch (e) { return null; }
}
async function removeRec(table, id, what) {
  if (!needOnline()) return false;
  if (!(await confirmBox('Remove <b>' + esc(what) + '</b>? It disappears from the app; its history stays in the sheet.', 'Remove', true))) return false;
  try {
    await adminCall('remove', { table, id }, 'Removed.', { background: !!LOCAL_TABLES[table] });
    const list = localList(table); if (list) { const i = list.findIndex(x => x[LOCAL_ID[table]] === id); if (i >= 0) list.splice(i, 1); saveBoot(); }
    return true;
  } catch (e) { return false; }
}
async function bulkPrompt(title, help, table, parentField, parentId, extra) {
  if (!needOnline()) return;
  const v = await formModal({ title, submit: 'Add all', fields: [{ name: 'lines', label: 'One per line', type: 'textarea', rows: 8, help }].concat(extra ? extra.fields : []) });
  if (!v) return;
  const lines = v.lines.split(/\r?\n/).map(s => s.trim()).filter(Boolean);
  if (!lines.length) return;
  try {
    const r = await adminCall('bulkAdd', Object.assign({ table, parentField, parentId, lines }, extra ? { compartmentId: v.compartmentId } : {}), '', { background: !!LOCAL_TABLES[table] });
    (r.rows || []).forEach(x => mergeLocal(table, x));
    toast('Added ' + r.added + '.');
  } catch (e) { return; }
  render();
}

/* =====================================================================
 *  Admin home
 * ===================================================================== */
route(/^admin$/, () => {
  if (!gearGuard()) return;
  const ags = st().agencies;
  if (!isAdmin()) { // Equipment lead: group gear only
    setPage('Group gear', '<p class="small muted" style="margin-top:0">You’re an Equipment lead: add and edit vehicles, compartments, bags, equipment, ropes and harnesses.</p><div class="list">' +
      ags.map(a => '<a class="li" href="#/admin/agency/' + a.AgencyID + '"><div class="grow"><div class="t">' + esc(a.Name) + '</div><div class="s">' + plural(st().vehicles.filter(v => v.AgencyID === a.AgencyID).length, 'vehicle') + '</div></div><span class="chev">›</span></a>').join('') +
      (ags.length ? '' : '<div class="empty">No agencies yet — an admin adds those.</div>') + '</div>' +
      '<div class="list" style="margin-top:12px"><a class="li" href="#/admin/labels"><div class="grow"><div class="t">Print barcode labels</div><div class="s">QR labels for bags and ropes</div></div><span class="chev">›</span></a></div>', { back: '#/', refreshable: true });
    return;
  }
  setPage('Admin', '<div class="section-title">Group gear <button class="btn small" id="addAg">+ Agency</button></div><div class="list">' +
    ags.map(a => '<a class="li" href="#/admin/agency/' + a.AgencyID + '"><div class="grow"><div class="t">' + esc(a.Name) + '</div><div class="s">' + plural(st().vehicles.filter(v => v.AgencyID === a.AgencyID).length, 'vehicle') + '</div></div><span class="chev">›</span></a>').join('') +
    (ags.length ? '' : '<div class="empty">Add your agency first (e.g. LFD, TCSO, or Dive Team), then its vehicles.</div>') + '</div>' +
    '<div class="section-title">Team</div><div class="list">' +
    '<a class="li" href="#/admin/gearlist"><div class="grow"><div class="t">Personal gear list</div><div class="s">Categories and items every member gets</div></div><span class="chev">›</span></a>' +
    '<a class="li" href="#/admin/catalog"><div class="grow"><div class="t">Brands &amp; items</div><div class="s">Fix typos, merge or remove brands and models</div></div><span class="chev">›</span></a>' +
    '<a class="li" href="#/reports/completion"><div class="grow"><div class="t">Inventory completion &amp; assignments</div><div class="s">Who’s done, who isn’t; which categories each member has</div></div><span class="chev">›</span></a>' +
    '<a class="li" href="#/cyl"><div class="grow"><div class="t">Scuba cylinders</div><div class="s">Add cylinders, hydro &amp; visual dates, print list</div></div><span class="chev">›</span></a>' +
    '<a class="li" href="#/service"><div class="grow"><div class="t">Gear servicing</div><div class="s">Log when regs (and anything with a service interval) are serviced</div></div><span class="chev">›</span></a>' +
    '<a class="li" href="#/team"><div class="grow"><div class="t">Team gear</div><div class="s">Spare gear by agency (TCSO / LFD) — issue, returns, history</div></div><span class="chev">›</span></a>' +
    '<a class="li" href="#/admin/evaluators"><div class="grow"><div class="t">Evaluators</div><div class="s">Who can log tank tests and give each kind of evaluation</div></div><span class="chev">›</span></a>' +
    '<a class="li" href="#/admin/evalforms"><div class="grow"><div class="t">Evaluation forms</div><div class="s">Skills check sheets evaluators fill in</div></div><span class="chev">›</span></a>' +
    '<a class="li" href="#/evals/year/' + new Date().getFullYear() + '"><div class="grow"><div class="t">Skills evaluations by year</div><div class="s">Who’s done, waiting approvals, print / PDF folder</div></div><span class="chev">›</span></a>' +
    '<a class="li" href="#/admin/users"><div class="grow"><div class="t">Members</div><div class="s">Add members, open their gear, disable accounts, temporary passwords</div></div><span class="chev">›</span></a>' +
    '<a class="li" href="#/admin/labels"><div class="grow"><div class="t">Print barcode labels</div><div class="s">QR labels for bags and ropes</div></div><span class="chev">›</span></a>' +
    '<a class="li" href="#/admin/settings"><div class="grow"><div class="t">Settings</div><div class="s">Security code, alert emails, owners, rope types</div></div><span class="chev">›</span></a></div>', { back: '#/', refreshable: true });
  $('#addAg').onclick = async () => {
    const v = await formModal({ title: 'Add agency', submit: 'Add', fields: [{ name: 'Name', label: 'Agency name', required: true, placeholder: 'e.g. Lacey Fire (LFD)' }] });
    if (v && await saveRec('Agencies', v, 'Agency added.')) render();
  };
});

route(/^admin\/agency\/([^/]+)$/, async (id) => {
  if (!gearGuard()) return;
  const a = st().agencies.find(x => x.AgencyID === id);
  if (!a) { location.hash = '#/admin'; return; }
  const all = st().vehicles.filter(v => v.AgencyID === id);
  const vs = all.filter(v => !isBoat(v)), boats = all.filter(isBoat);
  setPage(a.Name, (isAdmin() ? '<div class="btns" style="margin-bottom:12px"><button class="btn" id="renAg">Rename</button><button class="btn danger" id="rmAg">Remove agency</button></div>' : '') +
    '<div class="section-title">Vehicles &amp; storage locations <button class="btn small" id="addVeh">+ Vehicle</button></div><div class="list" data-sort-table="Vehicles">' +
    vs.map(v => '<div class="li static"><a class="grow" style="text-decoration:none;color:inherit" href="#/admin/vehicle/' + v.VehicleID + '"><div class="t">' + esc(v.Name) + '</div><div class="s">' + plural(vehBags(v.VehicleID).length, 'bag') + ' · ' + plural(vehComps(v.VehicleID).length, 'compartment') + '</div></a>' + orderBtns('Vehicles', v.VehicleID) + '</div>').join('') +
    (vs.length ? '' : '<div class="empty">No vehicles yet. A dive locker or trailer can be added as a “vehicle” too.</div>') + '</div>' +
    '<div class="section-title">Boats <button class="btn small" id="addBoat">+ Boat</button></div><div class="list" data-sort-table="Vehicles">' +
    boats.map(v => '<div class="li static"><a class="grow" style="text-decoration:none;color:inherit" href="#/admin/boat/' + v.VehicleID + '"><div class="t">🚤 ' + esc(v.Name) + '</div><div class="s">' + esc(boatInfo(v)) + ' · ' + plural(st().large.filter(l => l.VehicleID === v.VehicleID).length, 'equipment item') + '</div></a>' + orderBtns('Vehicles', v.VehicleID) + '</div>').join('') +
    (boats.length ? '' : '<div class="empty">No boats yet.</div>') + '</div>' +
    (isAdmin() ? '<div class="card small" id="alertWho">Checking who gets alert emails…</div>' : ''), { back: '#/admin' });
  if ($('#renAg')) $('#renAg').onclick = async () => { const v = await formModal({ title: 'Rename agency', values: a, fields: [{ name: 'Name', label: 'Name', required: true }] }); if (v && await saveRec('Agencies', { AgencyID: id, Name: v.Name })) render(); };
  if ($('#rmAg')) $('#rmAg').onclick = async () => { if (await removeRec('Agencies', id, a.Name)) location.hash = '#/admin'; };
  $('#addBoat').onclick = async () => {
    const r = await boatForm(null, id);
    if (r) { const rec = await saveRec('Vehicles', Object.assign({ Kind: 'Boat' }, r), 'Boat added.'); if (rec) location.hash = '#/admin/boat/' + rec.VehicleID; }
  };
  $('#addVeh').onclick = async () => {
    const v = await formModal({ title: 'Add vehicle', submit: 'Add', fields: [{ name: 'Name', label: 'Vehicle or location name', required: true, placeholder: 'e.g. Dive 31, Dive trailer, Dive locker' }, { name: 'Notes', label: 'Notes', type: 'textarea', rows: 2 }] });
    if (v) { const r = await saveRec('Vehicles', Object.assign({ AgencyID: id }, v), 'Vehicle added.'); if (r) location.hash = '#/admin/vehicle/' + r.VehicleID; }
  };
  if (isAdmin()) try {
    const r = await api('adminSettings');
    const leads = r.admins.filter(x => x.role === 'Lead' && (String(x.agency).toLowerCase() === a.Name.toLowerCase() || String(x.agency).toLowerCase() === 'all'));
    const box = $('#alertWho'); if (!box) return;
    box.innerHTML = '<b>Alert emails for ' + esc(a.Name) + '</b> go to the inspector and ' + (leads.length ? leads.map(l => esc(l.name || l.email) + ' (' + esc(l.email) + ')').join(', ') :
      '<b>all admins</b> — no Lead is set for this agency. Add a row in the sheet’s Admins tab with Role = Lead and Agency = “' + esc(a.Name) + '”.');
  } catch (e) { const box = $('#alertWho'); if (box) box.remove(); }
});

route(/^admin\/vehicle\/([^/]+)$/, (id) => {
  if (!gearGuard()) return;
  const v = st().vehicles.find(x => x.VehicleID === id);
  if (!v) { location.hash = '#/admin'; return; }
  if (isBoat(v)) { location.replace('#/admin/boat/' + id); return; }
  const comps = vehComps(id), bags = vehBags(id), large = st().large.filter(l => l.VehicleID === id);
  const compName = cid => (comps.find(c => c.CompartmentID === cid) || {}).Name || '<i>no compartment</i>';
  setPage(v.Name, '<div class="btns" style="margin-bottom:12px"><button class="btn" id="editVeh">Edit / move</button><a class="btn" href="#/admin/labels?scope=vehicle&id=' + id + '">Print labels</a><button class="btn danger" id="rmVeh">Remove</button></div>' +
    '<div class="section-title">Compartments (walk-around order) <span><button class="btn small" id="bulkComp">Bulk add</button> <button class="btn small" id="addComp">+ Add</button></span></div><div class="list" data-sort-table="Compartments">' +
    comps.map(c => '<div class="li static"><button class="linkbtn grow" style="text-align:left;color:inherit" data-comp="' + c.CompartmentID + '"><div class="t">' + esc(c.Name) + '</div><div class="s">' + plural(bags.filter(b => b.CompartmentID === c.CompartmentID).length, 'bag') + ' · ' + plural(large.filter(l => l.CompartmentID === c.CompartmentID).length, 'large item') + (compPhotoList(c).length ? ' · 📷 ' + compPhotoList(c).length : '') + '</div></button>' +
      '<a class="btn small" href="#/admin/comp/' + c.CompartmentID + '" title="Photos">📷</a>' + orderBtns('Compartments', c.CompartmentID) + '</div>').join('') +
    (comps.length ? '' : '<div class="empty">No compartments. Bulk add them in the order you walk around the rig (D1, D2, Rear, P1…).</div>') + '</div>' +
    '<div class="section-title">Bags <button class="btn small" id="addBag">+ Bag</button></div><div class="list">' +
    bags.map(b => '<a class="li" href="#/admin/bag/' + b.BagID + '"><div class="grow"><div class="t">' + esc(b.Name) + '</div><div class="s">' + compName(b.CompartmentID) + ' · ' + plural(st().items.filter(i => i.BagID === b.BagID).length, 'item') + ' · ' + plural(st().ropes.filter(r => r.BagID === b.BagID).length, 'rope') + '</div></div><span class="chev">›</span></a>').join('') +
    (bags.length ? '' : '<div class="empty">No bags yet.</div>') + '</div>' +
    '<div class="section-title">Large equipment (not in a bag) <span><button class="btn small" id="bulkLarge">Bulk add</button> <button class="btn small" id="addLarge">+ Add</button></span></div><div class="list">' +
    large.map(l => '<button class="li" data-large="' + l.EquipID + '"><div class="grow"><div class="t">' + esc(l.Name) + (Number(l.Qty) > 1 ? ' <span class="qty">× ' + esc(l.Qty) + '</span>' : '') + '</div><div class="s">' + compName(l.CompartmentID) + '</div></div><span class="chev">›</span></button>').join('') +
    (large.length ? '' : '<div class="empty">Tanks, Stokes basket, boat motor, tripod… anything stored loose on the rig.</div>') + '</div>', { back: '#/admin/agency/' + v.AgencyID });

  $('#editVeh').onclick = async () => {
    const r = await formModal({ title: 'Edit vehicle', values: v, fields: [{ name: 'Name', label: 'Name', required: true }, { name: 'AgencyID', label: 'Agency', type: 'select', options: agencyOpts() }, { name: 'Notes', label: 'Notes', type: 'textarea', rows: 2 }],
      actions: [{ label: '🚤 This is a boat', value: 'boat' }] });
    if (!r) return;
    if (r._action === 'boat') {
      if (bags.length || comps.length) { toast('Move or remove its ' + [comps.length && plural(comps.length, 'compartment'), bags.length && plural(bags.length, 'bag')].filter(Boolean).join(' and ') + ' first — a boat keeps a simple equipment list.', 'bad'); return; }
      const b = await boatForm(Object.assign({}, v, { BoatType: '' }));
      if (b && !b._action && await saveRec('Vehicles', Object.assign({ VehicleID: id, Kind: 'Boat' }, b), 'Changed to a boat.')) location.hash = '#/admin/boat/' + id;
      return;
    }
    if (await saveRec('Vehicles', Object.assign({ VehicleID: id }, r))) render();
  };
  $('#rmVeh').onclick = async () => { if (await removeRec('Vehicles', id, v.Name)) location.hash = '#/admin/agency/' + v.AgencyID; };
  $('#addComp').onclick = async () => { const r = await formModal({ title: 'Add compartment', submit: 'Add', fields: [{ name: 'Name', label: 'Compartment', required: true, placeholder: 'e.g. D1, Rear bay, Roof box' }] }); if (r && await saveRec('Compartments', { VehicleID: id, Name: r.Name })) render(); };
  $('#bulkComp').onclick = () => bulkPrompt('Add compartments', 'In walk-around order, e.g.<br>D1<br>D2<br>Rear bay', 'Compartments', 'VehicleID', id);
  onClick('[data-comp]', async (e, b) => {
    const c = comps.find(x => x.CompartmentID === b.dataset.comp);
    const r = await formModal({ title: 'Compartment', values: c, fields: [{ name: 'Name', label: 'Name', required: true }], actions: [{ label: 'Photos (' + compPhotoList(c).length + ')', value: 'photos' }, { label: 'Remove compartment', value: 'remove', danger: true }] });
    if (!r) return;
    if (r._action === 'photos') { location.hash = '#/admin/comp/' + c.CompartmentID; return; }
    if (r._action === 'remove') { if (await removeRec('Compartments', c.CompartmentID, c.Name)) render(); return; }
    if (await saveRec('Compartments', { CompartmentID: c.CompartmentID, Name: r.Name })) render();
  });
  $('#addBag').onclick = async () => {
    const r = await formModal({ title: 'Add bag', submit: 'Add', fields: [{ name: 'Name', label: 'Bag name', required: true, placeholder: 'e.g. Dive bag 1, Rope bag A' }, { name: 'CompartmentID', label: 'Compartment', type: 'select', options: compOpts(id) }] });
    if (r) { const rec = await saveRec('Bags', Object.assign({ VehicleID: id }, r), 'Bag added.'); if (rec) location.hash = '#/admin/bag/' + rec.BagID; }
  };
  const largeFields = [{ name: 'Name', label: 'Item', required: true }, { name: 'Qty', label: 'Quantity', type: 'number', min: 1, inputmode: 'numeric' }, { name: 'CompartmentID', label: 'Compartment', type: 'select', options: compOpts(id) }, { name: 'Notes', label: 'Notes', type: 'textarea', rows: 2 }];
  $('#addLarge').onclick = async () => { const r = await formModal({ title: 'Add large equipment', submit: 'Add', fields: largeFields, values: { Qty: 1 } }); if (r && await saveRec('LargeEquipment', Object.assign({ VehicleID: id }, r))) render(); };
  $('#bulkLarge').onclick = () => bulkPrompt('Add large equipment', 'One per line as <b>Name, qty</b> (qty optional), e.g.<br>SCBA bottle, 4<br>Stokes basket', 'LargeEquipment', 'VehicleID', id,
    { fields: [{ name: 'compartmentId', label: 'Put them in compartment', type: 'select', options: compOpts(id) }] });
  onClick('[data-large]', async (e, b) => {
    const l = large.find(x => x.EquipID === b.dataset.large);
    const r = await formModal({ title: 'Large equipment', values: l, fields: largeFields.concat([{ name: 'VehicleID', label: 'Vehicle', type: 'select', options: vehicleOpts() }]), actions: [{ label: 'Remove', value: 'remove', danger: true }] });
    if (!r) return;
    if (r._action === 'remove') { if (await removeRec('LargeEquipment', l.EquipID, l.Name)) render(); return; }
    if (r.VehicleID !== id) delete r.CompartmentID;
    if (await saveRec('LargeEquipment', Object.assign({ EquipID: l.EquipID }, r))) render();
  });
});

const ropeStatusOpts = ['In Service', 'Damaged - Review', 'Out of Service'];
function ropeFields() {
  const types = settings().ropeTypes || [];
  return [{ name: 'Name', label: 'Rope name', required: true, placeholder: 'e.g. 150 ft red' }, { name: 'Type', label: 'Type', type: 'select', options: [['', '— choose —']].concat(types.map(t => [t, t])) },
    { name: 'Length', label: 'Length (ft)', inputmode: 'numeric' }, { name: 'Color', label: 'Color' }, { name: 'Serial', label: 'Serial number' }, { name: 'Manufacturer', label: 'Manufacturer' },
    { name: 'LotNo', label: 'MFG lot #', placeholder: 'from the rope’s tag' }, { name: 'MfgDate', label: 'Date of MFG', type: 'date' },
    { name: 'InServiceDate', label: 'Date placed in service', type: 'date', help: 'Usage history in reports starts from this date.' }, { name: 'Notes', label: 'Notes', type: 'textarea', rows: 2 }];
}

route(/^admin\/bag\/([^/]+)$/, (id) => {
  if (!gearGuard()) return;
  const b = st().bags.find(x => x.BagID === id);
  if (!b) { location.hash = '#/admin'; return; }
  const v = st().vehicles.find(x => x.VehicleID === b.VehicleID) || {};
  const all = st().items.filter(i => i.BagID === id), ropes = st().ropes.filter(r => r.BagID === id);
  const items = all.filter(i => i.Kind !== 'Harness'), harnesses = all.filter(i => i.Kind === 'Harness');
  setPage(b.Name, '<div class="small muted" style="margin:-4px 2px 10px">' + esc(v.Name || '') + ' · label code <b>' + esc(b.Code) + '</b></div>' +
    '<div class="btns" style="margin-bottom:12px"><button class="btn" id="editBag">Edit / move</button><a class="btn" href="#/admin/labels?scope=bag&id=' + id + '">Print labels</a><button class="btn danger" id="rmBag">Remove</button></div>' +
    '<div class="section-title">Equipment <span><button class="btn small" id="bulkItem">Bulk add</button> <button class="btn small" id="addItem">+ Add</button></span></div><div class="list" data-sort-table="Items">' +
    items.map(i => '<div class="li static"><button class="linkbtn grow" style="text-align:left;color:inherit" data-item="' + i.ItemID + '"><div class="t">' + esc(i.Name) + (Number(i.Qty) > 1 ? ' <span class="qty">× ' + esc(i.Qty) + '</span>' : '') + '</div></button>' + orderBtns('Items', i.ItemID) + '</div>').join('') +
    (items.length ? '' : '<div class="empty">No equipment yet. Bulk add: one per line, <b>Name, qty</b>.</div>') + '</div>' +
    '<div class="section-title">Ropes <button class="btn small" id="addRope">+ Rope</button></div><div class="list">' +
    ropes.map(r => '<button class="li" data-rope="' + r.RopeID + '"><div class="grow"><div class="t">🪢 ' + esc(r.Name) + '</div><div class="s">' + [r.Type, r.Length && r.Length + ' ft', r.Serial && 'SN ' + r.Serial, r.LotNo && 'lot ' + r.LotNo, r.MfgDate && 'made ' + fmtDate(r.MfgDate), r.InServiceDate && 'in service ' + fmtDate(r.InServiceDate), r.Code].filter(Boolean).map(esc).join(' · ') + '</div>' +
      (r.DamageNotes && r.Status !== 'In Service' ? '<div class="damage-note">' + esc(r.DamageNotes) + '</div>' : '') + '</div>' + chip(r.Status === 'In Service' ? 'Good' : r.Status) + '<span class="chev">›</span></button>').join('') +
    (ropes.length ? '' : '<div class="empty">No ropes in this bag.</div>') + '</div>' +
    '<div class="section-title">Harnesses <button class="btn small" id="addHarness">+ Harness</button></div><div class="list">' +
    harnesses.map(h => '<button class="li" data-harness="' + h.ItemID + '"><div class="grow"><div class="t">🧗 ' + esc(h.Name) + '</div><div class="s">' + esc(harnessInfo(h)) + '</div></div><span class="chev">›</span></button>').join('') +
    (harnesses.length ? '' : '<div class="empty">No harnesses in this bag.</div>') + '</div>', { back: '#/admin/vehicle/' + b.VehicleID });

  $('#editBag').onclick = async () => {
    let vid = b.VehicleID;
    const r = await formModal({ title: 'Edit bag', values: b, fields: [{ name: 'Name', label: 'Name', required: true }, { name: 'VehicleID', label: 'Vehicle', type: 'select', options: vehicleOpts() }, { name: 'CompartmentID', label: 'Compartment', type: 'select', options: compOpts(vid) }, { name: 'Notes', label: 'Notes', type: 'textarea', rows: 2 }],
      onOpen: form => { form.elements.VehicleID.onchange = e => { vid = e.target.value; form.elements.CompartmentID.innerHTML = compOpts(vid).map(o => '<option value="' + esc(o[0]) + '">' + esc(o[1]) + '</option>').join(''); }; } });
    if (r && await saveRec('Bags', Object.assign({ BagID: id }, r))) render();
  };
  $('#rmBag').onclick = async () => { if (await removeRec('Bags', id, b.Name)) location.hash = '#/admin/vehicle/' + b.VehicleID; };
  const itemFields = [{ name: 'Name', label: 'Item', required: true }, { name: 'Qty', label: 'Quantity', type: 'number', min: 1, inputmode: 'numeric' }];
  $('#addItem').onclick = async () => { const r = await formModal({ title: 'Add equipment', submit: 'Add', fields: itemFields, values: { Qty: 1 } }); if (r && await saveRec('Items', Object.assign({ BagID: id }, r))) render(); };
  $('#bulkItem').onclick = () => bulkPrompt('Add equipment', 'One per line as <b>Name, qty</b> (qty optional), e.g.<br>Dive light, 2<br>Line reel<br>Carabiner, 6', 'Items', 'BagID', id);
  onClick('[data-item]', async (e, btn) => {
    const i = items.find(x => x.ItemID === btn.dataset.item);
    const r = await formModal({ title: 'Equipment', values: i, fields: itemFields.concat([{ name: 'BagID', label: 'Bag', type: 'select', options: st().bags.map(x => [x.BagID, x.Name + ' — ' + ((st().vehicles.find(vv => vv.VehicleID === x.VehicleID) || {}).Name || '')]) }]), actions: [{ label: 'Remove', value: 'remove', danger: true }] });
    if (!r) return;
    if (r._action === 'remove') { if (await removeRec('Items', i.ItemID, i.Name)) render(); return; }
    if (await saveRec('Items', Object.assign({ ItemID: i.ItemID }, r))) render();
  });
  $('#addHarness').onclick = async () => { const r = await harnessForm(null, id); if (r && await saveRec('Items', Object.assign({ BagID: id, Kind: 'Harness' }, r), 'Harness added.')) { refreshBoot(false).catch(() => {}); render(); } };
  onClick('[data-harness]', async (e, btn) => {
    const h = harnesses.find(x => x.ItemID === btn.dataset.harness);
    const r = await harnessForm(h, id);
    if (!r) return;
    if (r._action === 'remove') { if (await removeRec('Items', h.ItemID, h.Name)) render(); return; }
    if (await saveRec('Items', Object.assign({ ItemID: h.ItemID }, r))) { refreshBoot(false).catch(() => {}); render(); }
  });
  $('#addRope').onclick = async () => { const r = await formModal({ title: 'Add rope', submit: 'Add', fields: ropeFields(), values: { InServiceDate: todayISO() } }); if (r && await saveRec('Ropes', Object.assign({ BagID: id }, r), 'Rope added — print its label.')) render(); };
  onClick('[data-rope]', async (e, btn) => {
    const rp = ropes.find(x => x.RopeID === btn.dataset.rope);
    const r = await formModal({ title: rp.Name, intro: 'Label code ' + esc(rp.Code) + (rp.DamageNotes ? '<div class="damage-note">' + esc(rp.DamageNotes) + '</div>' : ''), values: rp,
      fields: ropeFields().concat([{ name: 'Status', label: 'Status', type: 'select', options: ropeStatusOpts, help: 'Set back to <b>In Service</b> after review to clear the damage note.' }]),
      actions: [{ label: 'Replace rope', value: 'replace' }, { label: 'Retire', value: 'retire', danger: true }] });
    if (!r) return;
    if (r._action === 'retire') {
      if (!needOnline()) return;
      if (!(await confirmBox('Retire <b>' + esc(rp.Name) + '</b>? Its log stays in the RopeLog tab.', 'Retire', true))) return;
      try { await adminCall('remove', { table: 'Ropes', id: rp.RopeID }, 'Rope retired.'); render(); } catch (err) { /* shown */ }
      return;
    }
    if (r._action === 'replace') {
      if (!needOnline()) return;
      const nr = await formModal({ title: 'Replace ' + rp.Name, intro: 'The old rope is retired (its log is kept) and the new one starts a clean history. Print the new rope’s label.', submit: 'Replace', fields: ropeFields(),
        values: { Name: rp.Name, Type: rp.Type, Length: rp.Length, Color: rp.Color, Manufacturer: rp.Manufacturer, InServiceDate: todayISO() } });
      if (!nr) return;
      try { await adminCall('ropeReplace', { ropeId: rp.RopeID, rope: nr }, 'Rope replaced — print its new label.'); render(); } catch (err) { /* shown */ }
      return;
    }
    if (await saveRec('Ropes', Object.assign({ RopeID: rp.RopeID }, r))) render();
  });
});

/* ---------- personal gear list (categories & default items) ---------- */
function reqCheckboxes() {
  return [{ type: 'html', html: '<div class="section-title" style="margin:14px 0 6px">Members must fill in</div>' }]
    .concat(REQ_FIELDS.map(f => ({ name: 'req_' + f, label: REQ_LABEL[f] + (f === 'Model' ? ' (model — also requires Brand)' : f === 'Brand' ? ' (make)' : ''), type: 'checkbox' })));
}
function reqValues(required) { const o = {}; normReq(required).forEach(f => { o['req_' + f] = true; }); return o; }
function reqFromForm(r) { const l = REQ_FIELDS.filter(f => r['req_' + f]); if (l.includes('Model') && !l.includes('Brand')) l.unshift('Brand'); return l.length ? l.join(', ') : 'None'; }

route(/^admin\/gearlist$/, () => {
  if (!adminGuard()) return;
  const specs = S.boot.specialties || [], types = S.boot.gearTypes || [];
  setPage('Personal gear list', '<p class="small muted" style="margin-top:0">Every member gets these items in their personal inventory. New items are added to every member right away. Removing one here doesn’t delete what members already have. Tap an item to choose which details members must fill in for it. Drag ⠿ (or use ↑ ↓) to change the order members see.</p>' +
    '<div data-sort-table="Specialties">' + specs.map(s => {
      const ts = types.filter(t => t.SpecialtyID === s.SpecialtyID);
      return '<div class="specblock"><div class="section-title"><span>' + esc(s.Name) + '</span><span>' + orderBtns('Specialties', s.SpecialtyID) + ' <button class="btn small" data-editspec="' + s.SpecialtyID + '">Edit</button></span></div><div class="list" data-sort-table="GearTypes">' +
        ts.map(t => '<div class="li static"><button class="linkbtn grow" style="text-align:left;color:inherit" data-type="' + t.TypeID + '"><div class="t">' + esc(t.Name) + '</div><div class="s" style="font-weight:400">' + (normReq(t.Required).length ? 'Required: ' + esc(normReq(t.Required).map(f => REQ_LABEL[f]).join(', ')) : 'Nothing required') + (Number(t.ServiceMonths) ? ' · service every ' + plural(Number(t.ServiceMonths), 'month') : '') + (t.Parts ? ' · parts: ' + esc(t.Parts) : '') + '</div></button>' + orderBtns('GearTypes', t.TypeID) + '</div>').join('') +
        '<div class="li static"><button class="btn small" data-addtype="' + s.SpecialtyID + '">+ Item</button><button class="btn small" data-bulktype="' + s.SpecialtyID + '">Bulk add</button>' + (ts.length > 1 ? '<button class="btn small" data-merge="' + s.SpecialtyID + '">Combine items</button>' : '') + '</div></div></div>';
    }).join('') + '</div><button class="btn block" id="addSpec" style="margin-top:12px">+ Add a gear category</button>' +
    '<a class="btn primary block" href="#/admin/gearmatch" style="margin-top:8px">Match everyone’s gear to this list</a>', { back: '#/admin' });
  $('#addSpec').onclick = async () => { const r = await formModal({ title: 'Add gear category', submit: 'Add', fields: [{ name: 'Name', label: 'Category', required: true, placeholder: 'e.g. Ice Rescue Gear' }] }); if (r && await saveRec('Specialties', r)) render(); };
  onClick('[data-editspec]', async (e, b) => {
    const s = specs.find(x => x.SpecialtyID === b.dataset.editspec);
    const r = await formModal({ title: 'Gear category', values: s, fields: [{ name: 'Name', label: 'Name', required: true }], actions: [{ label: 'Remove category', value: 'remove', danger: true }] });
    if (!r) return;
    if (r._action === 'remove') { if (await removeRec('Specialties', s.SpecialtyID, s.Name)) render(); return; }
    if (await saveRec('Specialties', { SpecialtyID: s.SpecialtyID, Name: r.Name })) render();
  });
  onClick('[data-addtype]', async (e, b) => {
    const r = await formModal({ title: 'Add item', submit: 'Add', values: reqValues('Brand'), fields: [{ name: 'Name', label: 'Item', required: true }].concat(reqCheckboxes()) });
    if (r && await saveRec('GearTypes', { SpecialtyID: b.dataset.addtype, Name: r.Name, Required: reqFromForm(r) })) render();
  });
  onClick('[data-merge]', async (e, b) => {
    const ts = types.filter(t => t.SpecialtyID === b.dataset.merge);
    const spec = specs.find(x => x.SpecialtyID === b.dataset.merge) || {};
    const r = await formModal({ title: 'Combine items — ' + spec.Name, submit: 'Next',
      intro: 'Tick the items to combine into one (e.g. 1st Stage and OCTO → Regs). Every member’s gear, Team gear stock and the brand list are updated.',
      values: {}, fields: ts.map((t, i) => ({ name: 'c' + i, label: t.Name, type: 'checkbox' })).concat([{ name: 'name', label: 'New item name', required: true, placeholder: 'e.g. Regs' },
        { name: 'months', label: 'Needs service every (months)', type: 'number', placeholder: 'blank = no service tracking', help: 'e.g. 24 = every 2 years' }]) });
    if (!r) return;
    const picked = ts.filter((t, i) => r['c' + i]);
    if (!picked.length) { toast('Tick at least one item.', 'bad'); return; }
    if (!(await confirmBox('Combine <b>' + picked.map(t => esc(t.Name)).join(' + ') + '</b> into <b>' + esc(r.name) + '</b>?<br><br>' +
      (picked.length > 1 ? 'Each member ends up with one ' + esc(r.name) + ' with a section for each part (' + picked.map(t => esc(t.Name)).join(', ') + '), each keeping its own brand, model and serial number.' : 'Every member’s ' + esc(picked[0].Name) + ' is renamed.') + ' Inventory history is kept.', 'Combine'))) return;
    if (!needOnline()) return;
    try {
      const x = await api('gearTypeMerge', { typeIds: picked.map(t => t.TypeID), name: r.name, serviceMonths: r.months });
      await refreshBoot(false); S.team = null; S.memberView = null;
      toast('Combined — ' + plural(x.members, 'member') + ' and ' + plural(x.team, 'Team gear item') + ' updated.'); render();
    } catch (err) { toast(err.message, 'bad'); }
  });
  onClick('[data-bulktype]', (e, b) => bulkPrompt('Add items', 'One item per line. Each starts with only Brand required — tap an item afterward to change that.', 'GearTypes', 'SpecialtyID', b.dataset.bulktype));
  onClick('[data-type]', async (e, b) => {
    const t = types.find(x => x.TypeID === b.dataset.type);
    const r = await formModal({ title: t.Name, values: Object.assign({ Name: t.Name, ServiceMonths: t.ServiceMonths || '', Parts: t.Parts || '' }, reqValues(t.Required)),
      intro: 'Renaming only changes the name for members who get it from now on (use Combine items to rename everyone’s). Required details apply to every member’s ' + esc(t.Name) + ' right away.',
      fields: [{ name: 'Name', label: 'Name', required: true }].concat(reqCheckboxes(), [{ name: 'ServiceMonths', label: 'Needs service every (months)', type: 'number', placeholder: 'blank = no service tracking', help: 'e.g. 24 for regs serviced every 2 years. Shows on the servicing page.' },
        { name: 'Parts', label: 'Parts (optional)', placeholder: 'e.g. 1st Stage, OCTO', help: 'Comma separated. Each part gets its own brand, model and serial number.' }]),
      actions: [{ label: 'Remove from list', value: 'remove', danger: true }] });
    if (!r) return;
    if (r._action === 'remove') { if (await removeRec('GearTypes', t.TypeID, t.Name)) render(); return; }
    if (await saveRec('GearTypes', { TypeID: t.TypeID, Name: r.Name, Required: reqFromForm(r), ServiceMonths: r.ServiceMonths, Parts: r.Parts.split(',').map(x => x.trim()).filter(Boolean).join(', ') })) render();
  });
});

/* ---------- brands & items ---------- */
route(/^admin\/catalog$/, () => {
  if (!adminGuard()) return;
  const brands = brandList();
  let filter = '';
  const draw = () => {
    const f = filter.toLowerCase();
    const shown = brands.filter(b => !f || b.toLowerCase().includes(f) || catalog().some(c => lcs(c.brand) === lcs(b) && c.item.toLowerCase().includes(f)));
    $('#catList').innerHTML = shown.map(b => {
      const items = catalog().filter(c => lcs(c.brand) === lcs(b) && c.item).sort((x, y) => x.item.localeCompare(y.item));
      return '<div class="section-title"><span>' + esc(b) + '</span><span><button class="btn small" data-addi="' + esc(b) + '">+ Item</button> <button class="btn small" data-brand="' + esc(b) + '">Edit</button></span></div><div class="list">' +
        items.map(c => '<button class="li" data-cid="' + esc(c.id || '') + '"><div class="grow"><div class="t">' + esc(c.item) + '</div><div class="s">' + (c.gearType ? 'For: ' + esc(c.gearType) : 'Any gear') + '</div></div><span class="chev">›</span></button>').join('') +
        (items.length ? '' : '<div class="empty">No items yet.</div>') + '</div>';
    }).join('') || '<div class="empty card">No brands yet. They’re added as members fill in their gear, or here.</div>';
    const gearOpts = cur => {
      const names = Array.from(new Set((S.boot.gearTypes || []).map(t => t.Name).concat((S.boot.myGear || []).map(g => g.Name)))).sort((a, b) => a.localeCompare(b));
      if (cur && !names.some(n => lcs(n) === lcs(cur))) names.push(cur);
      return [['', 'Any gear']].concat(names.map(n => [n, n]));
    };
    const call = async (data, msg) => { if (!needOnline()) return; try { await adminCall('catalogEdit', data, msg); render(); } catch (e) { /* shown */ } };
    onClick('[data-brand]', async (e, btn) => {
      const b = btn.dataset.brand;
      const r = await formModal({ title: 'Brand', intro: 'Renaming also updates every member’s gear that uses this brand. Rename to an existing brand to merge them.', values: { to: b },
        fields: [{ name: 'to', label: 'Brand name', required: true }], actions: [{ label: 'Remove brand from list', value: 'remove', danger: true }] });
      if (!r) return;
      if (r._action === 'remove') { if (await confirmBox('Remove <b>' + esc(b) + '</b> and its items from the pick list? Gear already recorded keeps it.', 'Remove', true)) call({ op: 'removeBrand', brand: b }, 'Removed.'); return; }
      if (r.to !== b) call({ op: 'renameBrand', from: b, to: r.to }, 'Brand renamed.');
    });
    onClick('[data-addi]', async (e, btn) => {
      const r = await formModal({ title: 'Add item to ' + btn.dataset.addi, submit: 'Add', fields: [{ name: 'item', label: 'Item / model', required: true }, { name: 'gearType', label: 'For which gear', type: 'select', options: gearOpts(''), help: 'Members only see this model on that kind of gear. “Any gear” shows it on every item.' }] });
      if (r) call({ op: 'add', brand: btn.dataset.addi, item: r.item, gearType: r.gearType }, 'Item added.');
    });
    onClick('[data-cid]', async (e, btn) => {
      const c = catalog().find(x => x.id === btn.dataset.cid); if (!c) return;
      const r = await formModal({ title: c.brand + ' — ' + c.item, intro: 'Renaming also updates every member’s gear that uses this item.', values: { to: c.item, gearType: c.gearType },
        fields: [{ name: 'to', label: 'Item / model', required: true }, { name: 'gearType', label: 'For which gear', type: 'select', options: gearOpts(c.gearType) }], actions: [{ label: 'Remove from list', value: 'remove', danger: true }] });
      if (!r) return;
      if (r._action === 'remove') { call({ op: 'removeItem', id: c.id }, 'Removed.'); return; }
      call({ op: 'renameItem', id: c.id, to: r.to, gearType: r.gearType }, 'Saved.');
    });
  };
  setPage('Brands & items', '<p class="small muted" style="margin-top:0">This is the shared pick list members choose from on each gear item. New brands and items are added automatically when members save them.</p>' +
    '<div class="row" style="margin-bottom:10px"><input type="search" id="catSearch" placeholder="Search brands or items" class="grow"><button class="btn" id="addBrand">+ Brand</button></div><div id="catList"></div>', { back: '#/admin' });
  $('#catSearch').oninput = e => { filter = e.target.value; draw(); };
  $('#addBrand').onclick = async () => {
    const r = await formModal({ title: 'Add brand', submit: 'Add', fields: [{ name: 'brand', label: 'Brand', required: true }] });
    if (r && needOnline()) { try { await adminCall('catalogEdit', { op: 'add', brand: r.brand }, 'Brand added.'); render(); } catch (e) { /* shown */ } }
  };
  draw();
});

/* ---------- members ---------- */
route(/^admin\/users$/, async () => {
  if (!adminGuard()) return;
  setPage('Members', '<div class="loading">Loading members…</div>', { back: '#/admin' });
  let users;
  const load = async () => { users = (await api('users')).users; };
  try { await load(); } catch (e) { setPage('Members', '<div class="err-msg">' + esc(e.message) + '</div>', { back: '#/admin' }); return; }
  const reload = async () => { try { await load(); S.boot.members = users.filter(x => x.active).map(x => ({ email: x.email, name: x.name })); } catch (e) { /* keep list */ } page(); };
  const draw = (filter = '') => {
    const f = filter.toLowerCase();
    const shown = users.filter(u => !f || (u.name + ' ' + u.email).toLowerCase().includes(f));
    $('#ulist').innerHTML = shown.map(u => '<div class="li static"><div class="grow"><div class="t">' + esc(u.name) + (u.isAdmin ? ' <span class="chip">' + esc(u.role || 'Admin') + '</span>' : '') +
      (!u.active ? ' <span class="chip bad">Disabled</span>' : u.pending ? ' <span class="chip warn">Not signed up yet</span>' : '') + '</div><div class="s">' + esc(u.email) +
      (u.lastLogin ? ' · last sign-in ' + fmtDate(u.lastLogin) : u.pending ? ' · added ' + fmtDate(u.created) : '') + '</div></div>' +
      '<a class="btn small" href="#/personal?m=' + encodeURIComponent(u.email) + '&reload=1">Gear</a><button class="btn small" data-u="' + esc(u.email) + '">⋯</button></div>').join('') || '<div class="empty">No members.</div>';
    onClick('[data-u]', async (e, b) => {
      const u = users.find(x => x.email === b.dataset.u);
      const fields = [{ name: 'first', label: 'First name', required: true }, { name: 'last', label: 'Last name', required: true }]
        .concat(u.pending ? [{ name: 'newEmail', label: 'Email', type: 'email', required: true, help: 'Can be changed until they create their account.' }] : [])
        .concat([{ name: 'active', label: u.pending ? 'Allowed to create an account' : 'Account active (can sign in)', type: 'checkbox' }]);
      const r = await formModal({ title: u.name, values: { first: u.first, last: u.last, active: u.active, newEmail: u.email },
        intro: (u.pending ? 'Hasn’t created an account yet. When they do, they confirm the spelling of their name and choose a password. You can set up their gear now.' : esc(u.email)) +
          '<br>Admins and Leads are set in the sheet’s <b>Admins</b> tab.',
        fields, actions: u.pending ? [] : [{ label: 'Set temporary password', value: 'pw' }] });
      if (!r || !needOnline()) return;
      if (r._action === 'pw') {
        const p = await formModal({ title: 'Temporary password for ' + u.name, intro: 'They sign in with it, then must choose their own.', submit: 'Set password', fields: [{ name: 'password', label: 'Temporary password (6+ characters)', required: true, autocomplete: 'off' }] });
        if (p) { try { await api('tempPassword', { email: u.email, password: p.password }); toast('Temporary password set. Tell ' + u.first + ' in person or by phone.'); } catch (err) { toast(err.message, 'bad'); } }
        return;
      }
      try {
        await api('userUpdate', { email: u.email, first: r.first, last: r.last, active: r.active, newEmail: u.pending ? r.newEmail : '' });
        toast('Saved.'); S.memberView = null; reload();
      } catch (err) { toast(err.message, 'bad'); }
    });
  };
  const page = () => {
    const pending = users.filter(u => u.pending && u.active).length;
    setPage('Members', '<div class="btns" style="margin-bottom:10px"><button class="btn primary" id="addMember">+ Add member</button><button class="btn" id="bulkMembers">Add several</button></div>' +
      '<input type="search" id="usearch" placeholder="Search name or email" style="margin-bottom:10px"><div class="list" id="ulist"></div>' +
      '<p class="small muted">' + plural(users.filter(u => u.active && !u.pending).length, 'member') + ' signed up' + (pending ? ', ' + pending + ' added but not signed up yet' : '') +
      '. Added members get their gear list right away, so you can assign categories (Reports → Inventory completion) and fill in details before they sign up. ' +
      'They then tap “Create an account” with the same email and the security code (Admin → Settings).</p>', { back: '#/admin' });
    $('#usearch').oninput = e => draw(e.target.value);
    $('#addMember').onclick = async () => {
      if (!needOnline()) return;
      const r = await formModal({ title: 'Add member', submit: 'Add', intro: 'Use the email they’ll sign up with (their agency email).',
        fields: [{ name: 'first', label: 'First name', required: true }, { name: 'last', label: 'Last name', required: true }, { name: 'email', label: 'Email', type: 'email', required: true, autocomplete: 'off' }] });
      if (!r) return;
      try { await api('addMembers', { members: [r] }); toast(r.first + ' added.'); await reload(); } catch (err) { toast(err.message, 'bad'); }
    };
    $('#bulkMembers').onclick = async () => {
      if (!needOnline()) return;
      const r = await formModal({ title: 'Add several members', submit: 'Add all', fields: [{ name: 'lines', label: 'One per line: First Last, email', type: 'textarea', rows: 8,
        help: 'e.g.<br>Sam Diver, sdiver@agency.gov<br>Jo Ann Smith, jsmith@agency.gov (everything before the last word is the first name)<br>You can paste two or three columns straight from a spreadsheet.' }] });
      if (!r) return;
      const members = [], bad = [];
      r.lines.split(/\r?\n/).map(l => l.trim()).filter(Boolean).forEach(l => {
        const parts = l.split(/\s*[,\t;]\s*/).filter(Boolean);
        const email = parts.find(x => /@/.test(x)) || '';
        const nameBits = parts.filter(x => x !== email);
        let first = '', last = '';
        if (nameBits.length >= 2) { first = nameBits[0]; last = nameBits.slice(1).join(' '); }
        else if (nameBits.length === 1) { const w = nameBits[0].split(/\s+/); last = w.pop() || ''; first = w.join(' '); }
        if (!email || !first || !last) bad.push(l); else members.push({ first, last, email });
      });
      if (!members.length) { toast('Nothing to add — use “First Last, email” on each line.', 'bad'); return; }
      try {
        const x = await api('addMembers', { members });
        const skipped = x.skipped.concat(bad.map(l => l + ' — couldn’t read'));
        await reload();
        if (skipped.length) await formModal({ title: 'Added ' + x.added + ' of ' + (members.length + bad.length), submit: '', intro: 'Not added:<br>' + skipped.map(esc).join('<br>') });
        else toast('Added ' + plural(x.added, 'member') + '.');
      } catch (err) { toast(err.message, 'bad'); }
    };
    draw();
  };
  page();
});

/* ---------- settings ---------- */
route(/^admin\/settings$/, async () => {
  if (!adminGuard()) return;
  setPage('Settings', '<div class="loading">Loading…</div>', { back: '#/admin' });
  let r;
  try { r = await api('adminSettings'); } catch (e) { setPage('Settings', '<div class="err-msg">' + esc(e.message) + '</div>', { back: '#/admin' }); return; }
  const s = r.settings;
  setPage('Settings', '<form class="card" id="setForm"><div class="err-msg" hidden></div>' +
    '<label class="f"><span>App name</span><input name="APP_NAME" type="text" value="' + esc(s.APP_NAME) + '"></label>' +
    '<label class="f"><span>Security code for new accounts</span><input name="SIGNUP_CODE" type="text" value="' + esc(s.SIGNUP_CODE) + '" autocomplete="off"><div class="help">Changing it doesn’t affect existing accounts.</div></label>' +
    '<label class="f"><span>Who can create an account</span><select name="INVITE_ONLY"><option value="No"' + (s.INVITE_ONLY !== 'Yes' ? ' selected' : '') + '>Anyone with the security code</option><option value="Yes"' + (s.INVITE_ONLY === 'Yes' ? ' selected' : '') + '>Only members an admin has added (and the security code)</option></select><div class="help">Add members in Admin → Members.</div></label>' +
    '<label class="f"><span>Alert emails</span><select name="ALERTS_ON"><option value="Yes"' + (s.ALERTS_ON !== 'No' ? ' selected' : '') + '>On — email when anything is missing or damaged</option><option value="No"' + (s.ALERTS_ON === 'No' ? ' selected' : '') + '>Off</option></select></label>' +
    '<label class="f"><span>Personal gear owners</span><input name="OWNERS" type="text" value="' + esc(s.OWNERS) + '"><div class="help">Comma separated. Leads whose Agency in the Admins tab matches an owner (or “All”) get personal-gear alerts for that owner’s gear.</div></label>' +
    '<div class="row"><label class="f grow"><span>Hydro test every (years)</span><input name="HYDRO_YEARS" type="number" min="1" inputmode="numeric" value="' + esc(s.HYDRO_YEARS || 5) + '"></label>' +
    '<label class="f grow"><span>Visual inspection every (months)</span><input name="VISUAL_MONTHS" type="number" min="1" inputmode="numeric" value="' + esc(s.VISUAL_MONTHS || 12) + '"></label></div>' +
    '<label class="f"><span>Rope types</span><input name="ROPE_TYPES" type="text" value="' + esc(s.ROPE_TYPES) + '"></label>' +
    '<label class="f"><span>Rope “type of use” choices</span><input name="USE_TYPES" type="text" value="' + esc(s.USE_TYPES) + '"></label>' +
    '<button class="btn primary block">Save settings</button></form>' +
    '<div class="card"><h2>Alert emails</h2><div class="small">' + r.admins.map(a => '<div>' + esc(a.name || a.email) + ' — ' + esc(a.role || 'Admin') + (a.agency ? ' · ' + esc(a.agency) : '') + '</div>').join('') + '</div>' +
    '<p class="small muted">Leads get alerts for their agency (group gear) or owner (personal gear); “All” gets everything. If no Lead matches, every admin gets it. Edit Role / Agency in the sheet’s Admins tab.' + (r.quota !== null ? ' Emails left today: ' + r.quota + '.' : '') + '</p>' +
    '<button class="btn block" id="testMail">Send me a test alert</button></div>', { back: '#/admin' });
  $('#setForm').onsubmit = async e => {
    e.preventDefault();
    if (!needOnline()) return;
    const d = Object.fromEntries(new FormData(e.target).entries());
    try { await adminCall('saveSettings', { settings: d }, 'Settings saved.'); render(); } catch (err) { const m = $('.err-msg', e.target); m.hidden = false; m.textContent = err.message; }
  };
  $('#testMail').onclick = async () => { try { const x = await api('testEmail'); toast('Test email sent to ' + x.sentTo + '.'); } catch (err) { toast(err.message, 'bad'); } };
});

/* ---------- labels ---------- */
route(/^admin\/labels$/, (q) => {
  if (!gearGuard()) return;
  const opt = { scope: q.scope || 'vehicle', id: q.id || '', bags: q.bags !== '0', ropes: q.ropes !== '0', size: q.size || 's2' };
  const base = appBase();
  const draw = () => {
    const ids = opt.scope === 'agency' ? agencyOpts() : opt.scope === 'vehicle' ? vehicleOpts() : st().bags.map(b => [b.BagID, b.Name + ' — ' + ((st().vehicles.find(v => v.VehicleID === b.VehicleID) || {}).Name || '')]);
    if (!ids.some(x => x[0] === opt.id)) opt.id = ids.length ? ids[0][0] : '';
    let bags = [];
    if (opt.scope === 'agency') { const vs = st().vehicles.filter(v => v.AgencyID === opt.id).map(v => v.VehicleID); bags = st().bags.filter(b => vs.includes(b.VehicleID)); }
    else if (opt.scope === 'vehicle') bags = vehBags(opt.id);
    else bags = st().bags.filter(b => b.BagID === opt.id);
    const vname = vid => (st().vehicles.find(v => v.VehicleID === vid) || {}).Name || '';
    const labels = [];
    bags.forEach(b => {
      if (opt.bags) labels.push({ code: b.Code, t: '🎒 ' + b.Name, v: vname(b.VehicleID) });
      if (opt.ropes) st().ropes.filter(r => r.BagID === b.BagID).forEach(r => labels.push({ code: r.Code, t: 'Rope: ' + r.Name, v: b.Name + ' · ' + vname(b.VehicleID) }));
    });
    const local = /^(localhost|127\.|192\.168\.|10\.)/.test(location.hostname) || location.protocol === 'file:';
    setPage('Print labels', '<div class="card noprint"><div class="row wrap">' +
      '<label class="f grow"><span>Labels for</span><select id="lScope"><option value="agency">Agency</option><option value="vehicle">Vehicle</option><option value="bag">One bag</option></select></label>' +
      '<label class="f grow"><span>Which</span><select id="lId">' + ids.map(o => '<option value="' + esc(o[0]) + '"' + (o[0] === opt.id ? ' selected' : '') + '>' + esc(o[1]) + '</option>').join('') + '</select></label></div>' +
      '<div class="row wrap"><label class="row"><input type="checkbox" id="lBags"' + (opt.bags ? ' checked' : '') + '> Bag labels</label><label class="row"><input type="checkbox" id="lRopes"' + (opt.ropes ? ' checked' : '') + '> Rope labels</label>' +
      '<label class="f grow" style="margin:0"><span>Size</span><select id="lSize"><option value="s125">1¼ in square</option><option value="s2">2 in square</option><option value="s3">3 × 1½ in</option></select></label></div>' +
      (local ? '<div class="err-msg" style="margin-top:10px">You’re on a test copy (' + esc(location.host) + '). Print from the real hosted app so the codes contain its address.</div>' : '') +
      '<button class="btn primary block" id="lPrint" style="margin-top:10px"' + (labels.length ? '' : ' disabled') + '>Print ' + plural(labels.length, 'label') + '</button><div class="help center">Print at 100% scale (no “fit to page”). Weatherproof label stock or lamination recommended.</div></div>' +
      '<div class="labels">' + labels.map(l => '<div class="label ' + opt.size + '">' + qrSvg(base + '#/scan/' + l.code, 3, 1) + '<div class="lt"><div>' + esc(l.t) + '</div><div class="veh">' + esc(l.v) + '</div><div class="code">' + esc(l.code) + '</div></div></div>').join('') + '</div>' +
      (labels.length ? '' : '<div class="empty card">Nothing to print for this choice.</div>'), { back: '#/admin', noVersion: true });
    $('#lScope').value = opt.scope; $('#lSize').value = opt.size;
    $('#lScope').onchange = e => { opt.scope = e.target.value; opt.id = ''; draw(); };
    $('#lId').onchange = e => { opt.id = e.target.value; draw(); };
    $('#lBags').onchange = e => { opt.bags = e.target.checked; draw(); };
    $('#lRopes').onchange = e => { opt.ropes = e.target.checked; draw(); };
    $('#lSize').onchange = e => { opt.size = e.target.value; draw(); };
    $('#lPrint').onclick = () => window.print();
  };
  draw();
});

/* =====================================================================
 *  Reports
 * ===================================================================== */
route(/^reports$/, () => {
  if (!adminGuard()) return;
  setPage('Reports', '<div class="list">' +
    '<a class="li" href="#/reports/attention"><div class="grow"><div class="t">⚠ Needs attention</div><div class="s">Deficient bags and rigs, damaged ropes, missing or damaged personal gear</div></div><span class="chev">›</span></a>' +
    '<a class="li" href="#/reports/build"><div class="grow"><div class="t">Build report</div><div class="s">Agency, vehicle or bag — print or save as PDF</div></div><span class="chev">›</span></a>' +
    '<a class="li" href="#/reports/personal"><div class="grow"><div class="t">Personal gear report</div><div class="s">Every member’s items with size, serial #, issue date, owner — CSV or PDF</div></div><span class="chev">›</span></a>' +
    '<a class="li" href="#/reports/completion"><div class="grow"><div class="t">✅ Inventory completion</div><div class="s">Who has completed their personal gear inventory, by category · email PDF records</div></div><span class="chev">›</span></a>' +
    '<a class="li" href="#/evals/year/' + new Date().getFullYear() + '"><div class="grow"><div class="t">✅ Skills evaluations</div><div class="s">By year: who has finished each check sheet · print or open the PDF folder</div></div><span class="chev">›</span></a>' +
    '<a class="li" href="#/reports/history"><div class="grow"><div class="t">Inventory history</div><div class="s">Every completed check, newest first</div></div><span class="chev">›</span></a></div>' +
    '<p class="small muted">Reports need a connection. Full history is also in the sheet’s Inventories, InventoryItems and RopeLog tabs.</p>', { back: '#/' });
});

function probList(ps, withComp) {
  return '<ul style="margin:4px 0 0;padding-left:18px">' + ps.map(p => '<li><b>' + esc(p.name) + '</b>' + (withComp && p.compartment ? ' <span class="muted">(' + esc(p.compartment) + ')</span>' : '') + ': ' + esc(p.status) + (p.note ? ' — ' + esc(p.note) : '') + '</li>').join('') + '</ul>';
}

route(/^reports\/attention$/, async () => {
  if (!adminGuard()) return;
  setPage('Needs attention', '<div class="loading">Loading…</div>', { back: '#/reports' });
  let r; try { r = await api('attention'); } catch (e) { setPage('Needs attention', '<div class="err-msg">' + esc(e.message) + '</div>', { back: '#/reports' }); return; }
  const sec = (t, n, body) => '<div class="section-title">' + t + ' <span class="chip' + (n ? ' bad' : ' good') + '">' + n + '</span></div>' + (n ? body : '<div class="card small muted">Nothing here.</div>');
  setPage('Needs attention', '<div class="btns noprint" style="margin-bottom:6px"><button class="btn" onclick="window.print()">Print / Save PDF</button></div>' +
    sec('Damaged ropes — review', r.ropes.length, '<div class="list">' + r.ropes.map(x => '<a class="li" href="#/admin/bag/' + x.bagId + '"><div class="grow"><div class="t">🪢 ' + esc(x.name) + '</div><div class="s">' + esc(x.bag) + '</div><div class="damage-note">' + esc(x.notes) + '</div></div><span class="chev">›</span></a>').join('') + '</div>') +
    sec('Deficient bags', r.bags.length, r.bags.map(x => '<div class="card"><b>' + esc(x.name) + '</b> <span class="muted small">' + esc(x.vehicle) + ' · ' + fmtDT(x.at) + ' · ' + esc(x.by) + '</span>' + probList(x.problems) + '</div>').join('')) +
    sec('Boat checks with problems', (r.boats || []).length, (r.boats || []).map(x => '<div class="card"><b>🚤 ' + esc(x.name) + '</b> <span class="muted small">' + fmtDT(x.at) + ' · ' + esc(x.by) + '</span>' + probList(x.problems) + '</div>').join('')) +
    sec('Full rig checks with problems', r.rigs.length, r.rigs.map(x => '<div class="card"><b>' + esc(x.name) + '</b> <span class="muted small">' + fmtDT(x.at) + ' · ' + esc(x.by) + '</span>' + probList(x.problems, true) + '</div>').join('')) +
    sec('Scuba cylinders failed or overdue', (r.cylinders || []).length, '<div class="list">' + (r.cylinders || []).map(c => '<a class="li" href="#/cyl/' + encodeURIComponent(c.id) + '"><div class="grow"><div class="t">🫧 ' + (c.tankNo ? '#' + esc(c.tankNo) + ' · ' : '') + 'SN ' + esc(c.serial) + '</div><div class="s">' +
      [c.type, c.owner].filter(Boolean).map(esc).join(' · ') + '</div><div class="s" style="margin-top:4px;display:flex;gap:4px;flex-wrap:wrap">' + dueChip(c.hydroDue, c.hydroResult, 'Hydro') + dueChip(c.visualDue, c.visualResult, 'Visual') + '</div></div><span class="chev">›</span></a>').join('') + '</div>') +
    sec('Personal gear missing or damaged', r.personal.length, '<div class="list">' + r.personal.map(x => '<a class="li" href="#/item/' + x.id + '?m=' + encodeURIComponent(x.email) + '"><div class="grow"><div class="t">' + esc(x.member) + ' — ' + esc(x.name) + '</div><div class="s">' + esc(x.specialty) + [[x.brand, x.model].filter(Boolean).join(' '), x.size && 'Size ' + x.size, x.serial && 'SN ' + x.serial, x.owner].filter(Boolean).map(s => ' · ' + esc(s)).join('') + ' · ' + fmtDate(x.at) + '</div>' + (x.note ? '<div class="s">' + esc(x.note) + '</div>' : '') + '</div>' + chip(x.status) + '</a>').join('') + '</div>'),
    { back: '#/reports' });
});

route(/^reports\/build$/, (q) => {
  if (!adminGuard()) return;
  const opt = { scope: q.scope || 'agency', id: q.id || '' };
  const draw = () => {
    const ids = opt.scope === 'agency' ? agencyOpts() : opt.scope === 'vehicle' ? vehicleOpts() : st().bags.map(b => [b.BagID, b.Name + ' — ' + ((st().vehicles.find(v => v.VehicleID === b.VehicleID) || {}).Name || '')]);
    if (!ids.some(x => x[0] === opt.id)) opt.id = ids.length ? ids[0][0] : '';
    setPage('Build report', '<div class="card noprint"><div class="seg" id="rScope" style="margin-bottom:10px"><button data-s="agency">Agency</button><button data-s="vehicle">Vehicle</button><button data-s="bag">Bag</button></div>' +
      '<select id="rId">' + ids.map(o => '<option value="' + esc(o[0]) + '"' + (o[0] === opt.id ? ' selected' : '') + '>' + esc(o[1]) + '</option>').join('') + '</select>' +
      '<button class="btn primary block" id="rGo" style="margin-top:10px"' + (ids.length ? '' : ' disabled') + '>Generate</button></div><div id="rOut"></div>', { back: '#/reports', noVersion: true });
    $$('#rScope button').forEach(b => { b.classList.toggle('on', b.dataset.s === opt.scope); b.onclick = () => { opt.scope = b.dataset.s; opt.id = ''; draw(); }; });
    $('#rId').onchange = e => { opt.id = e.target.value; };
    $('#rGo').onclick = async () => {
      const out = $('#rOut'); out.innerHTML = '<div class="loading">Building report…</div>';
      try { const r = await api('report', { scope: opt.scope, id: opt.id }); out.innerHTML = reportHtml(r.report); onClick('#rPrint', () => window.print(), out); }
      catch (e) { out.innerHTML = '<div class="err-msg">' + esc(e.message) + '</div>'; }
    };
  };
  draw();
});

function reportHtml(rep) {
  const s = rep.summary;
  return '<div class="report"><div class="row"><h2 class="grow" style="margin:6px 0">' + esc(settings().appName) + ' — ' + esc(rep.title) + '</h2><button class="btn noprint" id="rPrint">Print / Save PDF</button></div>' +
    '<div class="small muted">Generated ' + fmtDT(rep.generated) + '</div>' +
    '<div class="stats" style="margin-top:10px"><div class="stat"><b>' + s.good + '</b><span>bags good</span></div><div class="stat"><b style="color:var(--bad)">' + s.deficient + '</b><span>deficient</span></div><div class="stat"><b>' + s.never + '</b><span>never checked</span></div><div class="stat"><b' + (s.ropesFlagged ? ' style="color:var(--warn)"' : '') + '>' + s.ropesFlagged + '</b><span>of ' + s.ropes + ' ropes flagged</span></div></div>' +
    rep.vehicles.map(v => '<h2>' + esc(v.name) + '</h2>' +
      (v.rig ? '<div class="card"><b>Latest ' + (v.kind === 'Boat' ? 'boat' : 'full rig') + ' check:</b> ' + (v.rig.never ? 'none yet' : fmtDT(v.rig.at) + ' by ' + esc(v.rig.by) + (v.rig.problems.length ? probList(v.rig.problems, true) : ' — <span style="color:var(--good)">all present</span>')) + '</div>' : '') +
      v.bags.map(b => '<div class="card"><div class="row"><div class="grow"><b>' + esc(b.name) + '</b> <span class="muted small">' + esc(b.compartment) + ' · ' + plural(b.itemCount, 'item') + '</span></div>' + chip(b.status) + '</div>' +
        '<div class="small muted">' + (b.at ? 'Last inventory ' + fmtDT(b.at) + ' by ' + esc(b.by) : 'Never inventoried') + '</div>' +
        (b.problems.length ? probList(b.problems) : '') + (b.notes ? '<div class="small" style="margin-top:4px"><b>Notes:</b> ' + esc(b.notes) + '</div>' : '') +
        b.ropes.map(r => ropeReportHtml(r)).join('') + '</div>').join('') +
      (v.bags.length ? '' : '<div class="card small muted">No bags.</div>')).join('') + '</div>';
}

function ropeReportHtml(r) {
  return '<div class="hr"></div><div class="row"><div class="grow"><b>🪢 ' + esc(r.name) + '</b> <span class="small muted">' + [r.type, r.length && r.length + ' ft', r.color, r.serial && 'SN ' + r.serial, r.manufacturer, r.lotNo && 'lot ' + r.lotNo, r.mfgDate && 'MFG ' + fmtDate(r.mfgDate)].filter(Boolean).map(esc).join(' · ') + '</span></div>' + chip(r.status === 'In Service' ? 'Good' : r.status) + '</div>' +
    '<dl class="kv small" style="margin-top:6px"><dt>In service</dt><dd>' + (r.inService ? fmtDate(r.inService) + (r.ageDays !== null ? ' (' + (r.ageDays >= 365 ? (r.ageDays / 365).toFixed(1) + ' yrs' : r.ageDays + ' days') + ')' : '') : '—') + '</dd>' +
    '<dt>Uses</dt><dd>' + r.uses + (r.uses ? ' — ' + Object.keys(r.byType).map(k => esc(k) + ' ' + r.byType[k]).join(', ') : '') + '</dd>' +
    '<dt>Inspections</dt><dd>' + r.inspections + (r.lastInspection ? ' · last ' + fmtDate(r.lastInspection) : '') + '</dd>' +
    '<dt>Damage reports</dt><dd>' + (r.damage.length ? r.damage.map(d => fmtDate(d.at) + ' (' + esc(d.by) + '): ' + esc(d.desc)).join('<br>') : 'None') + '</dd></dl>' +
    (r.log.length ? '<div class="tablewrap" style="margin-top:6px"><table class="t"><tr><th>Inspected</th><th>By</th><th>Used</th><th>Date used</th><th>Type of use</th><th>Damage</th></tr>' +
      r.log.map(l => '<tr><td>' + fmtDate(l.at) + '</td><td>' + esc(l.by) + '</td><td>' + esc(l.used) + '</td><td>' + (l.dateUsed ? fmtDate(l.dateUsed) : '') + '</td><td>' + esc(l.useType) + '</td><td>' + (l.damage === 'Yes' ? '<b style="color:var(--warn)">Yes</b> ' + esc(l.desc) : 'No') + '</td></tr>').join('') + '</table></div>' : '');
}

route(/^reports\/personal$/, async () => {
  if (!adminGuard()) return;
  setPage('Personal gear report', '<div class="loading">Loading…</div>', { back: '#/reports' });
  let data; try { data = await api('personalReport'); } catch (e) { setPage('Personal gear report', '<div class="err-msg">' + esc(e.message) + '</div>', { back: '#/reports' }); return; }
  const rows = data.rows;
  const f = { member: '', spec: '', owner: '', status: '' };
  const members = Array.from(new Map(rows.map(r => [r.email, r.member])).entries());
  const specs = Array.from(new Map(rows.map(r => [r.specialtyId, r.specialty])).entries());
  const owners = Array.from(new Set(data.owners.concat(rows.map(r => r.owner).filter(Boolean))));
  const filtered = () => rows.filter(r => (!f.member || r.email === f.member) && (!f.spec || r.specialtyId === f.spec) && (!f.owner || (f.owner === '_none' ? !r.owner : r.owner === f.owner)) &&
    (!f.status || (f.status === 'notissued' ? r.issued === 'No' : r.issued === 'No' ? false : f.status === 'problems' ? (r.status === 'Missing' || r.status === 'Damaged') : f.status === 'never' ? !r.status : f.status === 'nodetails' ? (r.missing && r.missing.length) : true)));
  const sel = (id, label, opts) => '<label class="f grow"><span>' + label + '</span><select id="' + id + '"><option value="">All</option>' + opts.map(o => '<option value="' + esc(o[0]) + '">' + esc(o[1]) + '</option>').join('') + '</select></label>';
  setPage('Personal gear report', '<div class="card noprint"><div class="row wrap">' + sel('fMember', 'Member', members) + sel('fSpec', 'Category', specs) + '</div><div class="row wrap">' +
    sel('fOwner', 'Owner', owners.map(o => [o, o]).concat([['_none', '(no owner set)']])) + sel('fStatus', 'Show', [['problems', 'Missing or damaged'], ['never', 'Never inspected'], ['nodetails', 'Missing required details'], ['notissued', 'Not issued']]) + '</div>' +
    '<div class="btns"><button class="btn" id="pCsv">Download CSV</button><button class="btn" id="pPrint">Print / Save PDF</button></div></div><div id="pOut"></div>', { back: '#/reports', noVersion: true });
  const draw = () => {
    const rs = filtered();
    let lastMember = '';
    $('#pOut').innerHTML = '<div class="report"><h2 style="margin:6px 0">' + esc(settings().appName) + ' — Personal gear</h2><div class="small muted">' + plural(rs.length, 'item') + ' · generated ' + fmtDT(new Date().toISOString()) + '</div>' +
      '<div class="tablewrap card" style="padding:6px;margin-top:8px"><table class="t"><tr><th>Member</th><th>Category</th><th>Item</th><th>Brand</th><th>Model</th><th>Size</th><th>Serial #</th><th>Issued</th><th>Owner</th><th>Status</th><th>Inspected</th></tr>' +
      rs.map(r => { const m = r.member !== lastMember ? esc(r.member) : ''; lastMember = r.member; return '<tr><td><b>' + m + '</b></td><td>' + esc(r.specialty) + '</td><td>' + esc(r.name) + (r.missing && r.missing.length ? '<div class="tiny" style="color:var(--warn)">' + esc(needsText(r.missing)) + '</div>' : '') + '</td><td>' + esc(r.brand) + '</td><td>' + esc(r.model) + '</td><td>' + esc(r.size) + '</td><td>' + esc(r.serial) + '</td><td>' + (r.issueDate ? fmtDate(r.issueDate) : '') + '</td><td>' + esc(r.owner) + '</td><td>' + (r.issued === 'No' ? '<span class="chip">Not issued</span>' : chip(r.status, true)) + (r.note ? '<div class="tiny">' + esc(r.note) + '</div>' : '') + '</td><td>' + (r.checked ? fmtDate(r.checked) : '') + '</td></tr>'; }).join('') +
      '</table></div></div>';
  };
  ['fMember', 'fSpec', 'fOwner', 'fStatus'].forEach((id, i) => { $('#' + id).onchange = e => { f[['member', 'spec', 'owner', 'status'][i]] = e.target.value; draw(); }; });
  $('#pPrint').onclick = () => window.print();
  $('#pCsv').onclick = () => {
    const cols = [['member', 'Member'], ['email', 'Email'], ['specialty', 'Category'], ['name', 'Item'], ['brand', 'Brand'], ['model', 'Model'], ['size', 'Size'], ['serial', 'Serial number'], ['issueDate', 'Issue date'], ['owner', 'Owner'], ['issuedTxt', 'Issued'], ['notes', 'Notes'], ['status', 'Last status'], ['note', 'Inspection note'], ['checked', 'Last inspected'], ['checkedBy', 'Inspected by'], ['missingTxt', 'Missing required']];
    const q = v => '"' + String(v === undefined || v === null ? '' : v).replace(/"/g, '""') + '"';
    rows.forEach(r => { r.missingTxt = (r.missing || []).map(f => REQ_LABEL[f]).join('; '); r.issuedTxt = r.issued === 'No' ? 'Not issued' : r.issued === 'Yes' ? 'Yes' : ''; });
    const csv = [cols.map(c => q(c[1])).join(',')].concat(filtered().map(r => cols.map(c => q(c[0] === 'checked' && r.checked ? new Date(r.checked).toLocaleString() : r[c[0]])).join(','))).join('\r\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob(['﻿' + csv], { type: 'text/csv' }));
    a.download = 'personal-gear-' + todayISO() + '.csv';
    document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
  };
  draw();
});

route(/^reports\/history$/, async () => {
  if (!adminGuard()) return;
  setPage('Inventory history', '<div class="loading">Loading…</div>', { back: '#/reports' });
  let r; try { r = await api('history', { limit: 200 }); } catch (e) { setPage('Inventory history', '<div class="err-msg">' + esc(e.message) + '</div>', { back: '#/reports' }); return; }
  let type = '';
  const draw = () => {
    const rows = r.rows.filter(x => !type || x.type === type);
    setPage('Inventory history', '<div class="seg" id="hType" style="margin-bottom:10px"><button data-t="">All</button><button data-t="Bag">Bags</button><button data-t="Full Rig">Rig</button><button data-t="Personal">Personal</button></div><div class="list">' +
      rows.map(x => '<button class="li" data-inv="' + x.id + '"><div class="grow"><div class="t">' + esc(x.target) + '</div><div class="s">' + esc(x.type === 'Full Rig' ? 'Full rig check' : x.type === 'Boat' ? 'Boat check' : x.type) + ' · ' + fmtDT(x.at) + ' · ' + esc(x.by) + '</div>' + (x.alert ? '<div class="s">Alert: ' + esc(x.alert) + '</div>' : '') + '</div>' + (x.problems ? '<span class="chip bad">' + plural(x.problems, 'problem') + '</span>' : '<span class="chip good">OK</span>') + '</button>').join('') +
      (rows.length ? '' : '<div class="empty">No inventories yet.</div>') + '</div>', { back: '#/reports', keepScroll: true });
    $$('#hType button').forEach(b => { b.classList.toggle('on', b.dataset.t === type); b.onclick = () => { type = b.dataset.t; draw(); }; });
    onClick('[data-inv]', async (e, b) => {
      try {
        const d = await api('inventoryDetail', { id: b.dataset.inv });
        const inv = d.inventory;
        await formModal({ title: inv.Target, submit: '', intro: esc(inv.Type === 'Full Rig' ? 'Full rig check' : inv.Type === 'Boat' ? 'Boat check' : inv.Type) + ' · ' + fmtDT(inv.CompletedAt) + ' · ' + esc(inv.InspectorName) + (inv.Notes ? '<br><b>Notes:</b> ' + esc(inv.Notes) : ''),
          fields: [{ type: 'html', html: '<div class="list">' + d.lines.map(l => '<div class="li static"><div class="grow"><div class="t">' + esc(l.Name) + '</div><div class="s">' + [l.Kind, l.Compartment, [l.Brand, l.Model].filter(Boolean).join(' '), l.Size && 'Size ' + l.Size, l.Serial && 'SN ' + l.Serial, l.Owner].filter(Boolean).map(esc).join(' · ') + (l.Note ? '<br>' + esc(l.Note) : '') + '</div></div>' + chip(l.Status, l.Kind === 'Personal') + '</div>').join('') + '</div>' +
            (d.ropes.length ? '<div class="section-title">Rope inspections</div><div class="list">' + d.ropes.map(x => '<div class="li static"><div class="grow"><div class="t">🪢 ' + esc(x.Rope) + '</div><div class="s">Used: ' + esc(x.UsedSinceLast) + (x.DateUsed ? ' ' + fmtDate(x.DateUsed) : '') + (x.UseType ? ' · ' + esc(x.UseType) : '') + ' · Damage: ' + esc(x.Damage) + (x.DamageDesc ? ' — ' + esc(x.DamageDesc) : '') + '</div></div></div>').join('') + '</div>' : '') }] });
      } catch (err) { toast(err.message, 'bad'); }
    });
  };
  draw();
});

/* ---------- Inventory completion grid ---------- */
const ddmmyy = v => {
  if (!v) return '';
  const d = /^\d{4}-\d\d-\d\d$/.test(v) ? new Date(v + 'T12:00:00') : new Date(v);
  if (isNaN(d)) return '';
  const p = n => String(n).padStart(2, '0');
  return p(d.getDate()) + '/' + p(d.getMonth() + 1) + '/' + String(d.getFullYear()).slice(2);
};
const defaultSince = () => store.get('completionSince', new Date().getFullYear() + '-01-01');

route(/^reports\/completion$/, async () => {
  if (!adminGuard()) return;
  let since = defaultSince();
  let data = null;
  const load = async () => {
    setPage('Inventory completion', '<div class="loading">Loading…</div>', { back: '#/reports', noVersion: true });
    try { data = await api('completionGrid', { since }); } catch (e) { setPage('Inventory completion', '<div class="err-msg">' + esc(e.message) + '</div>', { back: '#/reports' }); return; }
    draw();
  };
  const cellHtml = (m, sp) => {
    const c = m.cats[sp.id], key = esc(m.email) + '|' + sp.id;
    if (c.state === 'unassigned') return '<td class="cg-un"><button data-cell="' + key + '">Unassigned</button></td>';
    if (c.state === 'complete') return '<td class="cg-ok"><button data-cell="' + key + '">✓ ' + ddmmyy(c.date) + '</button></td>';
    const why = [c.notChecked && c.notChecked + ' not inventoried', c.needDetails && c.needDetails + ' need details', !c.items && 'no items'].filter(Boolean).join(' · ');
    return '<td class="cg-no"><button data-cell="' + key + '">Not complete<small>' + esc(why) + '</small></button></td>';
  };
  const draw = () => {
    const ms = data.members, specs = data.specs;
    const all = ms.filter(m => m.allComplete).length;
    const some = ms.filter(m => m.completeCount > 0).length;
    setPage('Inventory completion',
      '<div class="card noprint"><label class="f" style="margin:0"><span>Counts as complete if inventoried on or after</span><input type="date" id="cgSince" value="' + esc(since) + '"></label>' +
      '<div class="help">A category is complete when every item in it has its required details and was inventoried on or after this date. Dates show as dd/mm/yy.</div></div>' +
      '<div class="stats"><div class="stat"><b style="color:var(--good)">' + all + '</b><span>of ' + ms.length + ' members fully complete</span></div>' +
      '<div class="stat"><b style="color:var(--warn)">' + (ms.length - all) + '</b><span>not complete</span></div></div>' +
      '<div class="cgwrap"><table class="cg"><thead><tr><th class="cg-name">Member</th>' + specs.map(sp => '<th>' + esc(sp.name) + '</th>').join('') + '</tr></thead><tbody>' +
      ms.map(m => '<tr><th class="cg-name"><a href="#/personal?m=' + encodeURIComponent(m.email) + '">' + esc(m.name) + '</a>' + (m.pending ? '<div class="tiny muted" style="font-weight:400">not signed up yet</div>' : '') + (m.allComplete ? ' <span class="chip good">All done</span>' : '') + '</th>' + specs.map(sp => cellHtml(m, sp)).join('') + '</tr>').join('') +
      '</tbody></table></div>' + (ms.length ? '' : '<div class="empty card">No members yet.</div>') +
      '<p class="small muted noprint">Tap a cell to open that member’s gear or to assign / unassign the category.</p>' +
      '<div class="btns noprint" style="margin-top:6px"><button class="btn primary" id="cgEmail"' + (ms.length ? '' : ' disabled') + '>✉️ Email inventories (PDF)</button><button class="btn" id="cgPrint">Print this table</button></div>',
      { back: '#/reports', noVersion: true });
    $('#cgSince').onchange = e => { since = e.target.value; store.set('completionSince', since); load(); };
    $('#cgPrint').onclick = () => window.print();
    onClick('[data-cell]', async (e, b) => {
      const [email, spId] = b.dataset.cell.split('|');
      const m = ms.find(x => x.email === email), sp = specs.find(x => x.id === spId), c = m.cats[spId];
      const un = c.state === 'unassigned';
      const info = un ? 'This category is not assigned to ' + esc(m.name) + '. It doesn’t appear in their app and isn’t counted.' :
        c.state === 'complete' ? 'Complete — inventoried ' + ddmmyy(c.date) + ' (' + plural(c.items, 'item') + ').' :
        'Not complete: ' + [c.notChecked && c.notChecked + ' of ' + c.items + ' items not inventoried since ' + ddmmyy(since), c.needDetails && c.needDetails + ' missing required details', !c.items && 'no items'].filter(Boolean).join('; ') + '.' +
        blockersHtml(c.blockers, since);
      const r = await formModal({ title: m.name + ' — ' + sp.name, intro: info, submit: '',
        actions: (un ? [] : [{ label: 'Open their ' + sp.name, value: 'open' }]).concat([{ label: (un ? 'Assign ' : 'Unassign ') + sp.name, value: 'toggle', danger: !un }]) });
      if (!r) return;
      if (r._action === 'open') { location.hash = '#/spec/' + spId + '?m=' + encodeURIComponent(email) + '&reload=1' + (since ? '&since=' + since : ''); return; }
      if (!needOnline()) return;
      if (!un && !(await confirmBox('Unassign <b>' + esc(sp.name) + '</b> from ' + esc(m.name) + '? It disappears from their app and from reports. Their items and history are kept and come back if you assign it again.', 'Unassign', true))) return;
      try { await api('assign', { email, specialtyId: spId, assigned: un }); toast(un ? 'Assigned.' : 'Unassigned.'); S.memberView = null; load(); } catch (err) { toast(err.message, 'bad'); }
    });
    $('#cgEmail').onclick = () => emailModal(ms, since);
  };
  await load();
});

/** Exactly which items keep a category from counting as complete, and why. */
function blockersHtml(list, since) {
  const rows = (list || []).map(b => {
    const why = [];
    if (!b.lastChecked) why.push('never inventoried');
    else if (b.before) why.push('last inventoried ' + ddmmyy(b.lastChecked) + ', before ' + ddmmyy(since));
    if ((b.missing || []).length) why.push('needs ' + b.missing.map(f => (REQ_LABEL[f] || f).toLowerCase()).join(', '));
    return '<li><b>' + esc(b.name) + '</b> — ' + esc(why.join('; ')) + (b.old ? ' <span class="muted">(kept after a replacement)</span>' : '') + '</li>';
  });
  return rows.length ? '<div class="lastfound" style="margin-top:10px"><b class="h">Holding it up</b><ul style="margin:4px 0 0;padding-left:18px">' + rows.join('') + '</ul></div>' : '';
}

async function emailModal(ms, since) {
  const cand = ms.filter(m => m.assigned > 0);
  const list = '<div class="section-title" style="margin:6px 0">Members</div><div class="list" style="max-height:38vh;overflow:auto">' + cand.map(m =>
    '<label class="li static" style="cursor:pointer"><input type="checkbox" class="emSel" value="' + esc(m.email) + '"' + (m.allComplete ? ' checked' : '') + ' style="width:22px;height:22px">' +
    '<div class="grow"><div class="t">' + esc(m.name) + '</div><div class="s">' + (m.allComplete ? 'All ' + m.assigned + ' categories complete' : m.completeCount + ' of ' + m.assigned + ' categories complete — what’s left is highlighted') + '</div></div></label>').join('') + '</div>' +
    '<div class="row" style="margin:6px 0 12px"><button type="button" class="linkbtn" id="emAll">Select all</button><button type="button" class="linkbtn" id="emDone">Only fully complete</button></div>';
  let picked = [];
  const r = await formModal({
    title: 'Email inventories (PDF)', submit: 'Send email',
    intro: 'Makes a PDF for each selected member with every assigned gear category and item. Items that are <b style="color:#8a1010">missing</b>, <b style="color:#8a4b00">damaged</b>, or <b style="color:#6b5a00">not inventoried</b> since ' + esc(ddmmyy(since)) + ' are highlighted in color, with a legend at the bottom.',
    values: { to: me().email, mode: 'each' },
    fields: [{ type: 'html', html: list },
      { name: 'mode', label: 'PDF files', type: 'select', options: [['each', 'One PDF per member (recommended)'], ['combined', 'One combined PDF, a page per member']] },
      { name: 'to', label: 'Send to', type: 'email', required: true, help: 'Defaults to you. Use your records email if you have one.' }],
    onOpen: form => {
      $('#emAll', form).onclick = () => $$('.emSel', form).forEach(c => { c.checked = true; });
      $('#emDone', form).onclick = () => $$('.emSel', form).forEach(c => { c.checked = cand.find(m => m.email === c.value).allComplete; });
      const orig = form.onsubmit;
      form.onsubmit = e => {
        picked = $$('.emSel', form).filter(c => c.checked).map(c => c.value);
        if (!picked.length) { e.preventDefault(); toast('Select at least one member.', 'bad'); return; }
        orig(e);
      };
    }
  });
  if (!r || !needOnline()) return;
  toast('Making ' + (r.mode === 'combined' ? 'the PDF' : plural(picked.length, 'PDF')) + '…');
  try {
    const x = await api('emailInventories', { emails: picked, since, mode: r.mode, to: r.to }, { timeout: 300000 });
    toast('Sent ' + plural(x.files, 'PDF') + ' (' + plural(x.sent, 'member') + ') to ' + x.to + '.');
  } catch (e) { toast(e.message, 'bad'); }
}

/* ---------- Evaluators: categories → people ---------- */
function applyLeadData(d) {
  S.boot.leadCats = d.leadCats; S.boot.evaluators = d.evaluators; if (d.evalForms) S.boot.evalForms = d.evalForms;
  saveBoot();
}
const catEvaluators = name => ((S.boot && S.boot.evaluators) || []).filter(e => (e.cats || []).some(c => c.toLowerCase() === name.toLowerCase()));
const catKindLabel = k => k === 'Cylinders' ? 'Logs hydro tests and visual inspections' : k === 'Evaluations' ? 'Gives skills evaluations'
  : k === 'Equipment' ? 'Adds and edits vehicles, bags, equipment, ropes and harnesses (no other admin access)' : 'Lead position';

route(/^admin\/evaluators$/, () => {
  if (!adminGuard()) return;
  const cats = leadCats();
  setPage('Evaluators', '<p class="small muted" style="margin-top:0">Pick a category to see who can do it, and add, change or remove people. Everyone shows up in the sheet’s Admins tab with a <b>LeadOf</b> column; people who aren’t admins are listed with Role <b>Evaluator</b> (no admin access).</p>' +
    '<div class="list">' + cats.map(c => {
      const n = catEvaluators(c.name).length;
      return '<a class="li" href="#/admin/evaluators/' + encodeURIComponent(c.id) + '"><div class="grow"><div class="t">' + esc(c.name) + '</div><div class="s">' + catKindLabel(c.kind) + '</div></div>' +
        '<span class="chip' + (n ? '' : ' warn') + '">' + (n ? plural(n, 'evaluator') : 'Nobody yet') + '</span><span class="chev">›</span></a>';
    }).join('') + '</div><button class="btn block" id="lcAdd">+ Add a category</button>', { back: '#/admin' });
  $('#lcAdd').onclick = async () => {
    const r = await formModal({ title: 'New category', values: { kind: 'Evaluations' }, fields: [{ name: 'name', label: 'Name', required: true, placeholder: 'e.g. Swift water evaluations' },
      { name: 'kind', label: 'Used for', type: 'select', options: [['Evaluations', 'Skills evaluations (pick it on an evaluation form)'], ['Other', 'Lead position only (shown in the Admins tab)']] }] });
    if (!r || !needOnline()) return;
    try { applyLeadData(await api('leadCatSave', { name: r.name, kind: r.kind })); toast('Added.'); render(); } catch (err) { toast(err.message, 'bad'); }
  };
});

route(/^admin\/evaluators\/([^/]+)$/, (id) => {
  if (!adminGuard()) return;
  const c = leadCats().find(x => x.id === id);
  if (!c) { location.replace('#/admin/evaluators'); return; }
  const list = catEvaluators(c.name);
  const forms = c.kind === 'Evaluations' ? evalForms().filter(f => (f.category || '').toLowerCase() === c.name.toLowerCase()) : [];
  const none = c.kind === 'Equipment' ? 'Nobody is listed yet. Admins can always manage group gear; people added here can too, without other admin access.'
    : c.kind === 'Cylinders' ? 'Nobody is listed, so right now <b>any member</b> can log tank tests. Add someone to limit it to the people listed.'
    : c.kind === 'Evaluations' ? 'Nobody is listed, so right now <b>any admin</b> can give these evaluations. Add someone to limit it to the people listed.' : 'Nobody is listed yet.';
  setPage(c.name, '<div class="card small"><b>' + catKindLabel(c.kind) + '</b>' + (forms.length ? '<div class="muted">Forms: ' + forms.map(f => esc(f.title)).join(', ') + '</div>' : '') +
    (c.kind === 'Cylinders' ? '<div class="muted">Only the people listed can log hydro and visual results. Everyone can still view the cylinders.</div>' : '') + '</div>' +
    '<div class="section-title"><span>Evaluators</span><span class="chip">' + list.length + '</span></div>' +
    (list.length ? '<div class="list">' + list.map(e => {
      const others = e.cats.filter(x => x.toLowerCase() !== c.name.toLowerCase());
      return '<div class="li"><div class="grow"><div class="t">' + esc(e.name) + '</div><div class="s">' + (e.isAdmin ? 'Admin' : 'Evaluator') + (e.signedUp ? '' : ' · not signed up yet') + (others.length ? ' · also ' + others.map(esc).join(', ') : '') + '</div></div>' +
        '<button class="btn small" data-edit="' + esc(e.email) + '">Edit</button><button class="btn small danger" data-rm="' + esc(e.email) + '">Remove</button></div>';
    }).join('') + '</div>' : '<div class="lastfound">' + none + '</div>') +
    '<button class="btn primary block" id="evAdd">+ Add evaluator</button>' +
    '<div class="btns" style="margin-top:14px"><button class="btn" id="lcRename">Rename category</button>' + (c.kind === 'Cylinders' || c.kind === 'Equipment' ? '' : '<button class="btn danger" id="lcRemove">Remove category</button>') + '</div>',
  { back: '#/admin/evaluators' });
  const save = async (email, cats, msg) => {
    if (!needOnline()) return;
    try { applyLeadData(await api('leadSet', { email, cats })); toast(msg); render(); } catch (err) { toast(err.message, 'bad'); }
  };
  $('#evAdd').onclick = async () => {
    const have = new Set(list.map(e => e.email));
    const opts = ((S.boot && S.boot.members) || []).filter(m => !have.has(m.email)).sort((a, b) => a.name.localeCompare(b.name));
    if (!opts.length) { toast('Everyone on the member list is already listed.', 'bad'); return; }
    const r = await formModal({ title: 'Add evaluator — ' + c.name, submit: 'Add', fields: [{ name: 'email', label: 'Member', type: 'select', options: [['', '— choose —']].concat(opts.map(m => [m.email, m.name])),
      help: 'Members who aren’t admins get Role “Evaluator” in the Admins tab: they can evaluate but get no admin access.' }] });
    if (!r || !r.email) return;
    const cur = ((S.boot.evaluators || []).find(e => e.email === r.email) || { cats: [] }).cats;
    save(r.email, cur.concat([c.name]), (opts.find(m => m.email === r.email) || {}).name + ' added.');
  };
  onClick('[data-rm]', async (e, b) => {
    const ev = list.find(x => x.email === b.dataset.rm);
    if (!(await confirmBox('Remove <b>' + esc(ev.name) + '</b> as a ' + esc(c.name) + ' evaluator?', 'Remove', true))) return;
    save(ev.email, ev.cats.filter(x => x.toLowerCase() !== c.name.toLowerCase()), 'Removed.');
  });
  onClick('[data-edit]', async (e, b) => {
    const ev = list.find(x => x.email === b.dataset.edit);
    const has = n => ev.cats.some(x => x.toLowerCase() === n.toLowerCase());
    const r = await formModal({ title: ev.name, intro: 'Categories ' + esc(ev.name.split(' ')[0]) + ' is an evaluator / lead for:',
      values: Object.fromEntries(leadCats().map((x, i) => ['c' + i, has(x.name)])), fields: leadCats().map((x, i) => ({ name: 'c' + i, label: x.name, type: 'checkbox' })) });
    if (!r) return;
    save(ev.email, leadCats().filter((x, i) => r['c' + i]).map(x => x.name), 'Saved.');
  });
  $('#lcRename').onclick = async () => {
    const r = await formModal({ title: 'Rename category', values: { name: c.name }, fields: [{ name: 'name', label: 'Name', required: true }], intro: 'Updates the Admins tab and evaluation forms too.' });
    if (!r || r.name === c.name || !needOnline()) return;
    try { applyLeadData(await api('leadCatSave', { id: c.id, name: r.name })); toast('Renamed.'); render(); } catch (err) { toast(err.message, 'bad'); }
  };
  if ($('#lcRemove')) $('#lcRemove').onclick = async () => {
    if (!(await confirmBox('Remove the <b>' + esc(c.name) + '</b> category? People keep their other categories.', 'Remove', true)) || !needOnline()) return;
    try { applyLeadData(await api('leadCatRemove', { id: c.id })); toast('Removed.'); location.hash = '#/admin/evaluators'; } catch (err) { toast(err.message, 'bad'); }
  };
});


/* ---------- Make every member's gear match the gear list ---------- */
route(/^admin\/gearmatch$/, async () => {
  if (!adminGuard()) return;
  setPage('Match everyone’s gear', '<div class="loading">Checking every member’s gear…</div>', { back: '#/admin/gearlist', noVersion: true });
  if (!needOnline()) return;
  let data, off = null, removeExtras = false, busy = false;
  const run = async (apply) => {
    busy = true;
    try { data = await api('gearMatch', { assign: off || undefined, removeExtras, apply }, { timeout: 180000 }); }
    catch (err) { busy = false; setPage('Match everyone’s gear', '<div class="err-msg">' + esc(err.message) + '</div>', { back: '#/admin/gearlist' }); return false; }
    busy = false;
    if (!off) { off = {}; Object.keys(data.unassigned).forEach(e => { off[e] = data.unassigned[e].slice(); }); }
    return true;
  };
  const draw = () => {
    const specs = data.specs, ms = data.members;
    const changed = ms.filter(m => m.changes), extrasN = ms.reduce((n, m) => n + m.extras.length, 0);
    const tot = k => ms.reduce((n, m) => n + m[k].length, 0);
    const line = (m) => {
      const parts = [];
      if (m.assign.length) parts.push('<b>Assign</b> ' + m.assign.map(esc).join(', '));
      if (m.unassign.length) parts.push('<b>Unassign</b> ' + m.unassign.map(esc).join(', '));
      if (m.add.length) parts.push('<b>Add</b> ' + m.add.map(esc).join(', '));
      if (m.restore.length) parts.push('<b>Put back</b> (removed earlier, details kept) ' + m.restore.map(esc).join(', '));
      if (m.rename.length) parts.push('<b>Rename</b> ' + m.rename.map(r => '“' + esc(r.from) + '” → ' + esc(r.to)).join(', '));
      if (m.extras.length) parts.push((removeExtras ? '<b>Remove</b> ' : '<span class="muted">Extra (kept)</span> ') + m.extras.map(esc).join(', '));
      return parts.join('<br>');
    };
    setPage('Match everyone’s gear',
      '<p class="small muted" style="margin-top:0">Every member gets every item on the personal gear list for the categories ticked below. Brand, serial, dates and other details on items they already have are never changed.</p>' +
      '<div class="section-title"><span>Who gets which categories</span><span><button class="btn small" id="gmAll">Tick all</button></span></div>' +
      '<div class="cgwrap"><table class="cg"><thead><tr><th class="cg-name">Member</th>' + specs.map(sp => '<th>' + esc(sp.name) + '</th>').join('') + '</tr></thead><tbody>' +
      ms.map(m => '<tr><th class="cg-name">' + esc(m.name) + (m.pending ? '<div class="tiny muted" style="font-weight:400">not signed up yet</div>' : '') + '</th>' + specs.map(sp => {
        const on = !(off[m.email] || []).includes(sp.id);
        return '<td><label style="display:flex;justify-content:center;align-items:center;min-height:44px;cursor:pointer"><input type="checkbox" data-m="' + esc(m.email) + '" data-sp="' + esc(sp.id) + '"' + (on ? ' checked' : '') + ' style="width:22px;height:22px"></label></td>';
      }).join('') + '</tr>').join('') + '</tbody></table></div>' +
      '<label class="f row" style="margin-top:12px"><input type="checkbox" id="gmExtras"' + (removeExtras ? ' checked' : '') + ' style="width:22px;height:22px"> <b>Also remove extra items</b></label>' +
      '<div class="help" style="margin-top:-6px">Items members added themselves, items no longer on the list, and duplicates' + (extrasN ? ' — ' + extrasN + ' found' : ' — none found') + '. Removed items stay in the sheet (Active = No).</div>' +
      '<div class="section-title"><span>Changes</span><span class="chip' + (changed.length ? ' warn' : ' good') + '">' + (changed.length ? plural(changed.length, 'member') : 'Everyone matches') + '</span></div>' +
      (changed.length ? '<div class="small" style="margin-bottom:8px">' + [['add', 'item', 'to add'], ['restore', 'item', 'to put back'], ['rename', 'item', 'to rename'], ['assign', 'category', 'to assign'], ['unassign', 'category', 'to unassign']].filter(x => tot(x[0])).map(x => '<b>' + tot(x[0]) + '</b> ' + (tot(x[0]) === 1 ? x[1] : x[1] === 'category' ? 'categories' : x[1] + 's') + ' ' + x[2]).join(' · ') + (removeExtras && extrasN ? ' · <b>' + plural(extrasN, 'item') + '</b> to remove' : '') + '</div>' +
        '<div class="list">' + changed.map(m => '<div class="li static"><div class="grow"><div class="t">' + esc(m.name) + '</div><div class="s" style="font-weight:400">' + line(m) + '</div></div></div>').join('') + '</div>' : '') +
      (!removeExtras && extrasN ? '<div class="section-title"><span>Extra items (kept)</span></div><div class="list">' + ms.filter(m => m.extras.length && !m.changes).map(m => '<div class="li static"><div class="grow"><div class="t">' + esc(m.name) + '</div><div class="s" style="font-weight:400">' + m.extras.map(esc).join(', ') + '</div></div></div>').join('') + '</div>' : '') +
      '<div class="submitbar"><div class="inner"><div class="grow progress">' + (changed.length ? '<b>' + plural(changed.length, 'member') + '</b> to update' : 'Nothing to change') + '</div><button class="btn primary" id="gmApply"' + (changed.length ? '' : ' disabled') + '>Apply</button></div></div>',
    { back: '#/admin/gearlist', keepScroll: true, noVersion: true });
    const again = async () => { if (busy) return; if (await run(false)) keepScrollRender(draw); };
    $$('[data-m]').forEach(cb => cb.onchange = () => {
      const l = off[cb.dataset.m] = (off[cb.dataset.m] || []).filter(x => x !== cb.dataset.sp);
      if (!cb.checked) l.push(cb.dataset.sp);
      again();
    });
    $('#gmAll').onclick = () => { Object.keys(off).forEach(e => { off[e] = []; }); again(); };
    $('#gmExtras').onchange = e => { removeExtras = e.target.checked; again(); };
    $('#gmApply').onclick = async () => {
      if (!(await confirmBox('Update gear for <b>' + plural(changed.length, 'member') + '</b>?', 'Apply'))) return;
      $('#gmApply').disabled = true; toast('Updating…');
      if (!(await run(true))) return;
      try { await refreshBoot(false); } catch (e) { /* offline */ }
      await run(false); toast('Done — everyone’s gear matches the list.'); keepScrollRender(draw);
    };
  };
  if (await run(false)) draw();
});

/* ---------- Team gear: spare personal gear by owning agency ---------- */
async function loadTeam(force) {
  if (S.team && !force) return S.team;
  if (navigator.onLine === false) { const c = store.get('team'); if (c) return (S.team = c); throw new Error('Team gear needs a connection the first time.'); }
  S.team = await api('teamList', {});
  S.queue.filter(op => op.kind === 'teamInspect').forEach(applyTeamInspect); // inspections still waiting to upload
  store.set('team', S.team);
  return S.team;
}
const yearNow = () => String(new Date().getFullYear());
const inspThisYear = t => String(t.lastInspected || '').slice(0, 4) === yearNow();
function inspChip(t) {
  if (!t.lastInspected) return '<span class="chip warn">Inspection due</span>';
  const d = ddmmyy(t.lastInspected);
  if (t.lastResult === 'Damaged' || t.lastResult === 'Missing') return '<span class="chip bad">' + esc(t.lastResult) + ' ' + d + '</span>';
  return inspThisYear(t) ? '<span class="chip good">✓ ' + d + '</span>' : '<span class="chip warn">Due · last ' + d + '</span>';
}
const teamDesc = t => [t.brand, t.model, t.size && 'size ' + t.size, t.serial && 'SN ' + t.serial].filter(Boolean).join(' · ');
function groupBySpec(list, specOf) {
  const out = []; const by = {};
  list.forEach(x => { const k = specOf(x) || 'Other'; if (!by[k]) { by[k] = []; out.push([k, by[k]]); } by[k].push(x); });
  return out;
}
async function teamItemForm(t, owner) {
  const d = await loadTeam();
  const typeOpts = [['', '— choose —']].concat(d.types.map(x => [x.typeId, x.specialty + ' – ' + x.name]));
  let picked = { Brand: '', Model: '', parts: null };
  const typeOf = form => d.types.find(y => y.typeId === form.elements.typeId.value);
  const typeName = form => { const x = typeOf(form); return x ? x.name : ''; };
  const curParts = form => { const x = typeOf(form); return x ? readParts(partNames(x.typeId), t && t.typeId === x.typeId ? t.parts : []) : []; };
  const drawBM = form => {
    const parts = curParts(form);
    const keep = {}; $$('#tgBM input', form).forEach(i => { keep[i.name] = i.value; });
    $('#tgBM', form).innerHTML = parts.length
      ? (t && !partsFilled(readParts(parts.map(p => p.name), t.parts)) && (t.brand || t.serial) ? '<div class="lastfound" style="margin-bottom:10px"><b class="h">Recorded before parts were set up</b>' + esc(teamDesc(t)) + ' — enter it under the right part.</div>' : '') +
        parts.map((p, i) => '<div class="partblock"><div class="parthead">' + esc(p.name) + '</div>' + comboHtml('Brand_' + i, keep['Brand_' + i] !== undefined ? keep['Brand_' + i] : p.brand, 'Brand', 'Start typing a brand') +
          comboHtml('Model_' + i, keep['Model_' + i] !== undefined ? keep['Model_' + i] : p.model, 'Model', 'Pick a brand first') +
          '<label class="f"><span>Serial number</span><input name="Serial_' + i + '" type="text" autocomplete="off" value="' + esc(keep['Serial_' + i] !== undefined ? keep['Serial_' + i] : p.serial) + '"></label></div>').join('')
      : comboHtml('Brand', keep.Brand !== undefined ? keep.Brand : (t ? t.brand : ''), 'Brand', 'Start typing a brand') + comboHtml('Model', keep.Model !== undefined ? keep.Model : (t ? t.model : ''), 'Model', 'Pick a brand first') +
        '<label class="f"><span>Serial number</span><input name="Serial" type="text" autocomplete="off" value="' + esc(keep.Serial !== undefined ? keep.Serial : (t ? t.serial : '')) + '"></label>';
    if (parts.length) parts.forEach((p, i) => wireBrandItem(form, () => [p.name, typeName(form)], 'Brand_' + i, 'Model_' + i));
    else wireBrandItem(form, () => typeName(form));
  };
  const v = await formModal({ title: t ? 'Edit ' + t.name : 'Add to Team gear', submit: 'Save',
    values: t ? { typeId: t.typeId, owner: t.owner, size: t.size, received: t.received, location: t.location, notes: t.notes } : { owner, received: todayISO() },
    fields: [{ name: 'typeId', label: 'Item', type: 'select', options: typeOpts, required: true }, { name: 'owner', label: 'Owned by', type: 'select', options: d.owners.map(o => [o, o]) },
      { type: 'html', html: '<div id="tgBM"></div>' },
      { name: 'size', label: 'Size' },
      { name: 'received', label: 'Received', type: 'date' }, { name: 'location', label: 'Where it’s kept', placeholder: 'e.g. Station 1 gear room, bin 3' }, { name: 'notes', label: 'Notes', type: 'textarea', rows: 2 }],
    onOpen: form => {
      drawBM(form);
      form.elements.typeId.addEventListener('change', () => drawBM(form));
      const orig = form.onsubmit;
      form.onsubmit = async e => {
        e.preventDefault();
        if (!form.elements.typeId.value) { toast('Pick the item.', 'bad'); return; }
        const parts = curParts(form);
        if (parts.length) {
          const out = [];
          for (let i = 0; i < parts.length; i++) {
            const bm = await checkBrandItem(form, [parts[i].name, typeName(form)], [], 'Brand_' + i, 'Model_' + i, parts[i].name);
            if (!bm) return;
            out.push({ name: parts[i].name, brand: bm.Brand, model: bm.Model, serial: form.elements['Serial_' + i].value.trim() });
          }
          picked = { Brand: '', Model: '', Serial: '', parts: out };
        } else {
          const bm = await checkBrandItem(form, typeName(form), []); // existing brand/model spelling wins; new ones are confirmed first
          if (!bm) return;
          picked = { Brand: bm.Brand, Model: bm.Model, Serial: form.elements.Serial.value.trim(), parts: null };
        }
        orig.call(form, e);
      };
    } });
  if (!v || !needOnline()) return null;
  try {
    S.team = await api('teamSave', { item: { id: t ? t.id : '', typeId: v.typeId, owner: v.owner, brand: picked.Brand, model: picked.Model, serial: picked.Serial, parts: picked.parts, size: v.size, received: v.received, location: v.location, notes: v.notes } });
    store.set('team', S.team); toast('Saved.');
    refreshBoot(false).catch(() => {}); // picks up any new brand / model for everyone's lists
    return S.team;
  } catch (e) { toast(e.message, 'bad'); return null; }
}

route(/^team$/, async () => {
  if (!adminGuard()) return;
  setPage('Team gear', '<div class="loading">Loading…</div>', { back: '#/' });
  let d; try { d = await loadTeam(true); } catch (e) { setPage('Team gear', '<div class="err-msg">' + esc(e.message) + '</div>', { back: '#/' }); return; }
  setPage('Team gear', '<p class="small muted" style="margin-top:0">Spare personal gear that isn’t issued to anyone, by the agency that owns it. Issue it to members from here, and returned gear comes back here.</p>' +
    '<div class="list">' + d.owners.map(o => {
      const stock = d.items.filter(t => t.owner === o && t.status === 'In stock').length;
      const out = d.issued.filter(g => g.owner === o).length;
      return '<a class="li" href="#/team/o/' + encodeURIComponent(o) + '"><div class="grow"><div class="t">' + esc(o) + '</div><div class="s">' + stock + ' in stock · ' + out + ' issued to members</div></div><span class="chev">›</span></a>';
    }).join('') + '</div><p class="small muted">Agencies come from the Owner list in Admin → Settings.</p>', { back: '#/', refreshable: true });
});

route(/^team\/o\/([^/]+)$/, async (owner, q) => {
  if (!adminGuard()) return;
  let d; try { d = await loadTeam(navigator.onLine !== false); } catch (e) { setPage('Team gear', '<div class="err-msg">' + esc(e.message) + '</div>', { back: '#/team' }); return; }
  const tab = (q && q.tab) || 'stock';
  const mine = d.items.filter(t => t.owner === owner);
  const stock = mine.filter(t => t.status === 'In stock'), retired = mine.filter(t => t.status === 'Retired');
  const issued = d.issued.filter(g => g.owner === owner).sort((a, b) => String(a.member).localeCompare(String(b.member)));
  const tabs = [['stock', 'In stock', stock.length], ['issued', 'Issued', issued.length], ['retired', 'Retired', retired.length], ['history', 'History', '']];
  const stockRow = t => '<a class="li" href="#/team/item/' + encodeURIComponent(t.id) + '"><div class="grow"><div class="t">' + esc(t.name) + '</div><div class="s">' + esc(teamDesc(t) || 'No details') + (t.location ? ' · ' + esc(t.location) : '') + '</div></div>' + (t.status === 'In stock' ? inspChip(t) : '') + '<span class="chev">›</span></a>';
  const doneN = stock.filter(inspThisYear).length;
  const grouped = (list, row, spec) => list.length ? groupBySpec(list, spec).map(([k, xs]) => '<div class="section-title"><span>' + esc(k) + '</span><span class="chip">' + xs.length + '</span></div><div class="list">' + xs.map(row).join('') + '</div>').join('') : '<div class="empty card">Nothing here.</div>';
  let body;
  if (tab === 'stock') body = (stock.length ? '<a class="rigcard" href="#/team/inspect/' + encodeURIComponent(owner) + '"><b>✓ Annual inspection ' + yearNow() + ' — ' + doneN + ' of ' + stock.length + ' done</b><span>' +
      (doneN === stock.length ? 'Everything in stock has been inspected this year.' : 'Go down the list and mark each item good, damaged or missing') + '</span></a>' : '') +
    '<button class="btn block" id="tgAdd">+ Add to ' + esc(owner) + ' stock</button>' + grouped(stock, stockRow, t => t.specialty);
  else if (tab === 'retired') body = grouped(retired, stockRow, t => t.specialty);
  else if (tab === 'issued') body = '<p class="small muted" style="margin-top:0">Members’ gear with Owner ' + esc(owner) + '. Tap one to open it.</p>' +
    grouped(issued, g => '<a class="li" href="#/item/' + encodeURIComponent(g.gearId) + '?m=' + encodeURIComponent(g.memberEmail) + '"><div class="grow"><div class="t">' + esc(g.member) + ' — ' + esc(g.name) + '</div><div class="s">' + esc(teamDesc(g)) + (g.issueDate ? ' · issued ' + fmtDate(g.issueDate) : '') + '</div></div>' + (g.old ? '<span class="chip warn">Old</span>' : '') + '<span class="chev">›</span></a>', g => g.specialty);
  else {
    const h = d.history.filter(x => x.owner === owner).slice(0, 200);
    body = h.length ? '<div class="list">' + h.map(x => '<div class="li static"><div class="grow"><div class="t">' + esc(x.action) + ' — ' + esc(x.item) + (x.member ? ' · ' + esc(x.member) : '') + '</div><div class="s">' + fmtDT(x.when) + ' · ' + esc(x.by) + (teamDesc(x) ? ' · ' + esc(teamDesc(x)) : '') + (x.note ? ' · ' + esc(x.note) : '') + '</div></div></div>').join('') + '</div>' : '<div class="empty card">No history yet.</div>';
  }
  setPage('Team gear — ' + owner, '<div class="tabs">' + tabs.map(([k, l, n]) => '<button data-tab="' + k + '" class="' + (tab === k ? 'on' : '') + '">' + l + (n ? ' <span class="badge">' + n + '</span>' : '') + '</button>').join('') + '</div>' + body,
    { back: '#/team', refreshable: true, noVersion: true });
  onClick('[data-tab]', (e, b) => location.replace('#/team/o/' + encodeURIComponent(owner) + (b.dataset.tab === 'stock' ? '' : '?tab=' + b.dataset.tab)));
  if ($('#tgAdd')) $('#tgAdd').onclick = async () => { if (await teamItemForm(null, owner)) render(); };
});

route(/^team\/item\/([^/]+)$/, async (id) => {
  if (!adminGuard()) return;
  let d; try { d = await loadTeam(navigator.onLine !== false); } catch (e) { setPage('Team gear', '<div class="err-msg">' + esc(e.message) + '</div>', { back: '#/team' }); return; }
  const t = d.items.find(x => x.id === id);
  if (!t) { setPage('Team gear', '<div class="empty card">Not found.</div>', { back: '#/team' }); return; }
  const hist = d.history.filter(x => x.teamGearId === id || (t.serial && x.serial && x.serial.toLowerCase() === t.serial.toLowerCase() && x.item === t.name));
  const row = (l, v) => v ? '<dt>' + l + '</dt><dd>' + esc(v) + '</dd>' : '';
  setPage(t.name, '<div class="card"><div class="muted small">' + esc(t.specialty) + ' · ' + esc(t.owner) + '</div><div style="font-size:20px;font-weight:700">' + esc(t.name) + '</div>' +
    '<span class="chip' + (t.status === 'In stock' ? ' good' : t.status === 'Retired' ? '' : ' warn') + '">' + esc(t.status === 'Issued' ? 'Issued to ' + t.issuedToName : t.status) + '</span>' +
    '<dl class="kv" style="margin-top:10px">' + ((t.parts || []).length && partsFilled(t.parts) ? t.parts.map(p => row(p.name, partsLine(p) || '—')).join('') : row('Brand', t.brand) + row('Model', t.model) + row('Serial', t.serial)) + row('Size', t.size) + row('Received', t.received && fmtDate(t.received)) + row('Kept at', t.location) + row('Notes', t.notes) + '</dl></div>' +
    (svcMonthsFor(t.typeId) && t.status !== 'Retired' ? svcBoxHtml({ last: t.lastService, by: t.serviceBy, note: t.serviceNote }, svcMonthsFor(t.typeId)) : '') +
    (t.status === 'In stock' ? '<div class="section-title">Annual inspection</div><div class="card"><div class="row"><div class="grow">' +
      (t.lastInspected ? 'Last inspected ' + fmtDate(t.lastInspected) + (t.lastInspBy ? ' by ' + esc(t.lastInspBy) : '') + (t.pendingInsp ? ' <span class="muted small">(uploads when online)</span>' : '') : 'Never inspected') +
      (t.lastInspNote ? '<div class="damage-note">' + esc(t.lastInspNote) + '</div>' : '') + '</div>' + inspChip(t) + '</div>' +
      '<button class="btn block" id="tgInspect" style="margin-top:10px">Inspect this item</button></div>' +
      '<button class="btn primary block" id="tgIssue">Issue to a member</button>' : '') +
    '<div class="btns" style="margin-top:8px"><button class="btn" id="tgEdit">Edit</button>' +
    (t.status === 'In stock' ? '<button class="btn" id="tgRetire">Retire</button><button class="btn danger" id="tgDel">Delete</button>' : t.status === 'Retired' ? '<button class="btn" id="tgBack">Put back in stock</button>' : '') + '</div>' +
    '<div class="section-title">History</div>' + (hist.length ? '<div class="list">' + hist.map(x => '<div class="li static"><div class="grow"><div class="t">' + esc(x.action) + (x.member ? ' — ' + esc(x.member) : '') + '</div><div class="s">' + fmtDT(x.when) + ' · ' + esc(x.by) + (x.note ? ' · ' + esc(x.note) : '') + '</div></div></div>').join('') + '</div>' : '<div class="empty card">No history yet.</div>'),
  { back: '#/team/o/' + encodeURIComponent(t.owner), noVersion: true });
  const status = async (st, msg, note) => { if (!needOnline()) return; try { S.team = await api('teamStatus', { id, status: st, note }); store.set('team', S.team); toast(msg); render(); } catch (e) { toast(e.message, 'bad'); } };
  $('#tgEdit').onclick = async () => { if (await teamItemForm(t)) render(); };
  if ($('#svcLog')) $('#svcLog').onclick = () => svcLogModal('Service — ' + t.name + (t.serial ? ' SN ' + t.serial : ''), [{ kind: 'team', id: t.id }], async () => { await loadTeam(true); render(); });
  if ($('#tgInspect')) $('#tgInspect').onclick = async () => {
    const bad = t.lastResult === 'Damaged' || t.lastResult === 'Missing';
    const r = await formModal({ title: 'Inspect ' + t.name, submit: 'Save inspection', intro: esc(teamDesc(t)),
      values: { status: 'Present', note: bad ? t.lastInspNote : '' },
      fields: [{ name: 'status', label: 'Result', type: 'select', options: [['Present', 'Good'], ['Damaged', 'Damaged'], ['Missing', 'Missing']] }, { name: 'note', label: 'Note', placeholder: 'What’s wrong, or anything worth recording' }] });
    if (!r) return;
    if (r.status !== 'Present' && !r.note && !(await confirmBox('Save without a note about what’s wrong?', 'Save'))) return;
    enqueue({ kind: 'teamInspect', owner: t.owner, completedAt: new Date().toISOString(), lines: [{ id: t.id, status: r.status, note: r.note || '' }] });
    toast('Inspection saved.'); render();
  };
  if ($('#tgRetire')) $('#tgRetire').onclick = async () => {
    const v = await formModal({ title: 'Retire ' + t.name, submit: 'Retire', fields: [{ name: 'note', label: 'Why?', required: true, placeholder: 'e.g. failed inspection, worn out, lost' }] });
    if (v) status('Retired', 'Retired.', v.note);
  };
  if ($('#tgBack')) $('#tgBack').onclick = () => status('In stock', 'Back in stock.');
  if ($('#tgDel')) $('#tgDel').onclick = async () => { if (await confirmBox('Delete this entry? Use it only for something entered by mistake — use Retire for gear taken out of service.', 'Delete', true)) { await status('Removed', 'Deleted.'); location.hash = '#/team/o/' + encodeURIComponent(t.owner); } };
  if ($('#tgIssue')) $('#tgIssue').onclick = async () => {
    if (!needOnline()) return;
    const ms = ((S.boot && S.boot.members) || []).slice().sort((a, b) => a.name.localeCompare(b.name));
    const v = await formModal({ title: 'Issue ' + t.name, submit: 'Issue', intro: esc(teamDesc(t)),
      values: { issueDate: todayISO() }, fields: [{ name: 'email', label: 'Member', type: 'select', required: true, options: [['', '— choose —']].concat(ms.map(m => [m.email, m.name])) }, { name: 'issueDate', label: 'Date issued', type: 'date' }] });
    if (!v || !v.email) return;
    const send = extra => api('teamIssue', Object.assign({ stockId: id, memberEmail: v.email, issueDate: v.issueDate }, extra || {}));
    try { await send(); }
    catch (e) {
      if (e.code !== 'HAS_CURRENT') { toast(e.message, 'bad'); return; }
      const name = (ms.find(m => m.email === v.email) || {}).name || 'They';
      const w = await formModal({ title: 'Their current ' + t.name.toLowerCase(), submit: 'Issue', intro: esc(e.message),
        values: { owner: t.owner }, fields: [{ name: 'oldTo', label: 'What happens to the one being replaced?', type: 'select', required: true, options: [['', '— choose —'], ['stock', 'Returned to Team gear stock'], ['keep', name.split(' ')[0] + ' keeps the one being replaced too']],
            help: 'If kept, the one being replaced is listed as “' + t.name + ' (old)” until it’s returned. The new one is listed as “' + t.name + '”.' },
          { name: 'owner', label: 'If returned: whose stock?', type: 'select', options: S.team.owners.map(o => [o, o]) }, { name: 'note', label: 'Condition / reason (optional)' }] });
      if (!w || !w.oldTo) return;
      try { await send(w); } catch (e2) { toast(e2.message, 'bad'); return; }
    }
    S.memberView = null;
    if (v.email === me().email) { try { await refreshBoot(false); } catch (e) { /* offline */ } }
    await loadTeam(true);
    toast('Issued.'); render();
  };
});


/* ---------- Team gear: annual inspection checklist (works offline) ---------- */
route(/^team\/inspect\/([^/]+)$/, async (owner) => {
  if (!adminGuard()) return;
  let d; try { d = await loadTeam(navigator.onLine !== false); } catch (e) { setPage('Team gear', '<div class="err-msg">' + esc(e.message) + '</div>', { back: '#/team' }); return; }
  const key = 'teaminsp:' + owner;
  const dr = draft(key);
  const draw = () => {
    const stock = d.items.filter(t => t.owner === owner && t.status === 'In stock')
      .sort((a, b) => (inspThisYear(a) - inspThisYear(b)) || String(a.specialty).localeCompare(String(b.specialty)) || String(a.name).localeCompare(String(b.name)));
    Object.keys(dr.lines).forEach(k => { if (!stock.some(t => t.id === k)) delete dr.lines[k]; });
    const names = {}; stock.forEach(t => { names[t.id] = t.name + (t.serial ? ' · SN ' + t.serial : ''); });
    const marked = stock.filter(t => dr.lines[t.id]).length, doneN = stock.filter(inspThisYear).length;
    const prev = {}; stock.forEach(t => { if (t.lastResult === 'Damaged' || t.lastResult === 'Missing') prev[t.id] = { status: t.lastResult, note: t.lastInspNote }; });
    setPage('Inspect ' + owner + ' stock', '<div class="card small"><b>Annual inspection ' + yearNow() + '</b> — ' + doneN + ' of ' + stock.length + ' done so far. Items not done this year are listed first.</div>' +
      '<div class="row" style="margin-bottom:8px"><div class="grow small muted">Tap = good · ⋯ = damaged / missing</div><button class="btn small" id="allBtn">All good</button></div>' +
      '<div class="ck">' + stock.map(t => ckRow(t.id, esc(t.name) + ' <span class="muted small">' + esc(t.specialty) + '</span>',
        esc(teamDesc(t) || 'No details') + (t.location ? ' · ' + esc(t.location) : '') + (inspThisYear(t) ? ' · <b>done ' + ddmmyy(t.lastInspected) + '</b>' : ''), dr.lines[t.id], prev[t.id] || null)).join('') + '</div>' +
      (stock.length ? '' : '<div class="empty card">Nothing in ' + esc(owner) + ' stock.</div>') +
      '<div class="submitbar"><div class="inner"><div class="grow progress"><b>' + marked + ' of ' + stock.length + '</b> marked</div><button class="btn primary" id="submitBtn"' + (marked ? '' : ' disabled') + '>Save ' + plural(marked, 'inspection') + '</button></div></div>',
    { back: '#/team/o/' + encodeURIComponent(owner), keepScroll: true, noVersion: true });
    wireChecklist(dr, names, () => keepScrollRender(draw), { Present: 'Good' }, prev);
    $('#allBtn').onclick = () => { stock.forEach(t => { if (!dr.lines[t.id]) dr.lines[t.id] = { status: 'Present', note: '' }; }); saveDrafts(); keepScrollRender(draw); };
    $('#submitBtn').onclick = () => {
      const lines = stock.filter(t => dr.lines[t.id]).map(t => ({ id: t.id, status: dr.lines[t.id].status, note: dr.lines[t.id].note || '' }));
      if (!lines.length) return;
      enqueue({ kind: 'teamInspect', owner, completedAt: new Date().toISOString(), lines });
      dropDraft(key);
      const bad = lines.filter(l => l.status !== 'Present').length;
      toast('Saved ' + plural(lines.length, 'inspection') + (bad ? ' — ' + plural(bad, 'problem') : '') + '.');
      location.hash = '#/team/o/' + encodeURIComponent(owner);
    };
  };
  window.scrollTo(0, 0);
  draw();
});


/* ---------- Gear servicing (regs every 2 years, etc.) ---------- */
route(/^service$/, async (q) => {
  if (!adminGuard()) return;
  setPage(svcTitle(), '<div class="loading">Loading…</div>', { back: '#/' });
  if (!needOnline()) return;
  let d; try { d = await api('serviceList', {}); } catch (e) { setPage(svcTitle(), '<div class="err-msg">' + esc(e.message) + '</div>', { back: '#/' }); return; }
  const tab = (q && q.tab) || 'due';
  const sel = new Set();
  d.items.forEach(x => { x.st = svcState(x.lastService, x.months); });
  const rank = { overdue: 0, none: 1, soon: 2, ok: 3 };
  const draw = () => {
    const due = d.items.filter(x => x.st.s !== 'ok');
    const list = (tab === 'due' ? due : d.items).slice().sort((a, b) => rank[a.st.s] - rank[b.st.s] || String(a.st.due).localeCompare(String(b.st.due)) || String(a.member || a.owner).localeCompare(String(b.member || b.owner)));
    const row = x => '<div class="li static svcrow"><label style="display:flex;align-items:center;padding-right:8px;cursor:pointer"><input type="checkbox" data-sel="' + esc(x.kind + ':' + x.id) + '"' + (sel.has(x.kind + ':' + x.id) ? ' checked' : '') + ' style="width:22px;height:22px"></label>' +
      '<a class="grow" style="color:inherit;text-decoration:none" href="' + (x.kind === 'team' ? '#/team/item/' + encodeURIComponent(x.id) : '#/item/' + encodeURIComponent(x.id) + '?m=' + encodeURIComponent(x.memberEmail)) + '">' +
      '<div class="t">' + esc(x.kind === 'team' ? x.owner + ' stock' : x.member) + ' — ' + esc(x.name) + '</div><div class="s">' + esc([x.brand, x.model, x.serial && 'SN ' + x.serial].filter(Boolean).join(' · ') || 'No details') +
      ' · ' + (x.lastService ? 'last ' + ddmmyy(x.lastService) + ', due ' + ddmmyy(x.st.due) : 'never logged') + '</div></a>' + svcChip(x.lastService, x.months) + '</div>';
    const counts = { overdue: 0, none: 0, soon: 0 }; d.items.forEach(x => { if (counts[x.st.s] !== undefined) counts[x.st.s]++; });
    setPage(svcTitle(), '<div class="stats"><div class="stat"><b style="color:var(--bad)">' + counts.overdue + '</b><span>overdue</span></div><div class="stat"><b style="color:var(--warn)">' + counts.soon + '</b><span>due in 60 days</span></div><div class="stat"><b>' + counts.none + '</b><span>no service date</span></div></div>' +
      '<p class="small muted" style="margin-top:0">' + d.types.map(t => esc(t.name) + ': every ' + plural(t.months, 'month')).join(' · ') + '. Members’ items and Team gear stock. Tick the ones that were serviced and tap <b>Mark serviced</b> — handy when a batch comes back from the shop.</p>' +
      '<div class="tabs"><button data-tab="due" class="' + (tab === 'due' ? 'on' : '') + '">Needs service <span class="badge">' + due.length + '</span></button><button data-tab="all" class="' + (tab === 'all' ? 'on' : '') + '">All</button></div>' +
      (list.length ? '<div class="row" style="margin:6px 0"><button class="btn small" id="svAll">Tick all shown</button><div class="grow"></div></div><div class="list">' + list.map(row).join('') + '</div>' : '<div class="empty card">Nothing needs service.</div>') +
      (d.types.length ? '' : '<div class="lastfound">No item has a service interval yet. Set one in Admin → Personal gear list → tap an item → “Needs service every (months)”.</div>') +
      '<div class="submitbar"><div class="inner"><div class="grow progress"><b>' + sel.size + '</b> ticked</div><button class="btn primary" id="svMark"' + (sel.size ? '' : ' disabled') + '>Mark serviced</button></div></div>',
    { back: '#/', keepScroll: true, noVersion: true });
    $$('[data-sel]').forEach(cb => cb.onchange = () => { cb.checked ? sel.add(cb.dataset.sel) : sel.delete(cb.dataset.sel); keepScrollRender(draw); });
    onClick('[data-tab]', (e, b) => location.replace('#/service' + (b.dataset.tab === 'due' ? '' : '?tab=' + b.dataset.tab)));
    if ($('#svAll')) $('#svAll').onclick = () => { list.forEach(x => sel.add(x.kind + ':' + x.id)); keepScrollRender(draw); };
    $('#svMark').onclick = () => svcLogModal('Mark ' + plural(sel.size, 'item') + ' serviced', Array.from(sel).map(k => { const i = k.indexOf(':'); return { kind: k.slice(0, i), id: k.slice(i + 1) }; }),
      async () => { S.memberView = null; S.team = null; try { await refreshBoot(false); } catch (e) { /* */ } render(); });
  };
  draw();
});


/* ---------- Harnesses in bags (tracked like ropes): type (class 1–3), brand, model, serial, date of MFG ---------- */
function harnessAge(mfg) {
  if (!/^\d{4}-\d\d-\d\d$/.test(String(mfg || ''))) return '';
  const y = (Date.now() - new Date(mfg + 'T00:00:00').getTime()) / (365.25 * 864e5);
  return y < 1 ? 'under 1 yr old' : Math.floor(y) + ' yr' + (Math.floor(y) === 1 ? '' : 's') + ' old';
}
function harnessInfo(h) {
  return [h.HarnessType && 'Class ' + h.HarnessType, [h.Brand, h.Model].filter(Boolean).join(' '), h.Serial && 'SN ' + h.Serial,
    h.MfgDate && 'MFG ' + fmtDate(h.MfgDate) + ' (' + harnessAge(h.MfgDate) + ')', h.InServiceDate && 'in service ' + fmtDate(h.InServiceDate)].filter(Boolean).join(' · ');
}
async function harnessForm(h, bagId) {
  let picked = null;
  const r = await formModal({ title: h ? h.Name : 'Add harness', submit: h ? 'Save' : 'Add',
    values: h ? { Name: h.Name, HarnessType: h.HarnessType, Serial: h.Serial, MfgDate: h.MfgDate, InServiceDate: h.InServiceDate, Notes: h.Notes, BagID: h.BagID } : { Name: 'Harness', HarnessType: '', InServiceDate: todayISO() },
    fields: [{ name: 'Name', label: 'Name', required: true, help: 'e.g. Harness 3, or the name on its tag' },
      { name: 'HarnessType', label: 'Type', type: 'select', required: true, options: [['', '— choose —'], ['1', 'Class 1'], ['2', 'Class 2'], ['3', 'Class 3']] },
      { type: 'html', html: comboHtml('Brand', h ? h.Brand : '', 'Brand', 'Start typing a brand') + comboHtml('Model', h ? h.Model : '', 'Model', 'Pick a brand first') },
      { name: 'Serial', label: 'Serial number' },
      { name: 'MfgDate', label: 'Date of manufacture', type: 'date', required: true },
      { name: 'InServiceDate', label: 'Date placed in service', type: 'date' },
      { name: 'Notes', label: 'Notes', type: 'textarea', rows: 2 }].concat(h ? [{ name: 'BagID', label: 'Bag', type: 'select', options: st().bags.map(x => [x.BagID, x.Name + ' — ' + ((st().vehicles.find(vv => vv.VehicleID === x.VehicleID) || {}).Name || '')]) }] : []),
    actions: h ? [{ label: 'Remove', value: 'remove', danger: true }] : [],
    onOpen: form => {
      wireBrandItem(form, 'Harness');
      const orig = form.onsubmit;
      form.onsubmit = async e => {
        e.preventDefault();
        const bm = await checkBrandItem(form, 'Harness', []); // existing spelling wins; new brands / models are confirmed first
        if (!bm) return;
        picked = bm;
        orig.call(form, e);
      };
    } });
  if (!r || r._action) return r;
  return Object.assign(r, { Brand: picked ? picked.Brand : '', Model: picked ? picked.Model : '' });
}


/* ---------- Compartment photos (admins and Equipment leads) ---------- */
/** Shrinks a photo on the phone before upload (longest side 1600 px, JPEG) — a few hundred KB instead of several MB. */
async function shrinkPhoto(file, max, q) {
  max = max || 1600; q = q || 0.82;
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error('That file isn’t a photo the app can read.')); i.src = url; });
    const k = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
    const cv = document.createElement('canvas'); cv.width = Math.round(img.naturalWidth * k); cv.height = Math.round(img.naturalHeight * k);
    cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height);
    return cv.toDataURL('image/jpeg', q).split(',')[1];
  } finally { URL.revokeObjectURL(url); }
}
route(/^admin\/comp\/([^/]+)$/, (id) => {
  if (!gearGuard()) return;
  const c = st().compartments.find(x => x.CompartmentID === id);
  if (!c) { location.replace('#/admin'); return; }
  const v = st().vehicles.find(x => x.VehicleID === c.VehicleID) || {};
  const list = compPhotoList(c);
  const setPhotos = photos => { mergeLocal('Compartments', { CompartmentID: id, Photos: JSON.stringify(photos) }); };
  setPage(c.Name + ' photos', '<p class="small muted" style="margin-top:0">' + esc(v.Name || '') + ' · ' + esc(c.Name) + '. Photos are kept in Google Drive and only load when someone taps 📷, so they don’t make the app bigger or slower. Members see them on the vehicle page and in the full rig check.</p>' +
    '<label class="btn primary block" style="text-align:center">+ Add photo<input type="file" id="cpFile" accept="image/*" style="display:none"></label>' +
    '<div class="list" style="margin-top:12px">' + list.map((p, i) => '<div class="li static"><div class="grow"><div class="t">' + esc(p.c || 'Photo ' + (i + 1)) + '</div><div class="s">Added ' + fmtDate(p.at) + (p.by ? ' by ' + esc(p.by) : '') + '</div></div>' +
      '<button class="btn small" data-photos="' + esc(id) + '" data-start="' + i + '">View</button><button class="btn small danger" data-rmphoto="' + esc(p.f) + '">Remove</button></div>').join('') +
    (list.length ? '' : '<div class="empty">No photos yet. Add one of the open compartment so people can see where everything goes.</div>') + '</div>',
  { back: '#/admin/vehicle/' + c.VehicleID, noVersion: true });
  $('#cpFile').onchange = async e => {
    const f = e.target.files[0]; e.target.value = '';
    if (!f || !needOnline()) return;
    const meta = await formModal({ title: 'Add photo', submit: 'Upload', fields: [{ name: 'caption', label: 'Caption (optional)', placeholder: 'e.g. Door open, top shelf' }] });
    if (!meta) return;
    toast('Uploading…');
    try {
      const data = await shrinkPhoto(f);
      const r = await api('photoAdd', { compartmentId: id, data, mime: 'image/jpeg', caption: meta.caption }, { timeout: 120000 });
      setPhotos(r.photos); toast('Photo added.'); render();
    } catch (err) { toast(err.message, 'bad'); }
  };
  onClick('[data-rmphoto]', async (e, b) => {
    if (!(await confirmBox('Remove this photo? It’s moved to the Drive trash.', 'Remove', true)) || !needOnline()) return;
    try { const r = await api('photoRemove', { compartmentId: id, fileId: b.dataset.rmphoto }); setPhotos(r.photos); toast('Removed.'); render(); } catch (err) { toast(err.message, 'bad'); }
  });
});


/* ---------- Boats: paddle or power, owner, brand / model; power boats add motor brand, size and battery ---------- */
async function boatForm(v, agencyId) {
  let picked = null;
  const val = v || { BoatType: '', AgencyID: agencyId || '', Battery: '' };
  const r = await formModal({ title: v ? (isBoat(v) ? 'Edit boat' : 'Boat details') : 'Add boat', submit: v ? 'Save' : 'Add', values: val,
    fields: [{ name: 'Name', label: 'Boat name', required: true, placeholder: 'e.g. Boat 1, Zodiac, Rescue raft' },
      { name: 'BoatType', label: 'Paddle or power', type: 'select', required: true, options: [['', '— choose —'], ['Paddle', 'Paddle boat'], ['Power', 'Power boat']] },
      { name: 'AgencyID', label: 'Owner', type: 'select', required: true, options: [['', '— choose —']].concat(agencyOpts()) },
      { type: 'html', html: comboHtml('Brand', val.Brand || '', 'Brand', 'Start typing a brand', true) + comboHtml('Model', val.Model || '', 'Model', 'Pick a brand first', true) },
      { type: 'html', html: '<div id="powerBox" class="partblock"' + (val.BoatType === 'Power' ? '' : ' hidden') + '><div class="parthead">Motor</div>' +
        comboHtml('MotorBrand', val.MotorBrand || '', 'Motor brand', 'Start typing a brand', true) +
        '<label class="f"><span>Motor size *</span><input name="MotorSize" type="text" value="' + esc(val.MotorSize || '') + '" placeholder="e.g. 25 HP"></label>' +
        '<label class="f"><span>Battery *</span><select name="Battery"><option value="">— choose —</option><option value="Yes"' + (val.Battery === 'Yes' ? ' selected' : '') + '>Yes — has a battery</option><option value="No"' + (val.Battery === 'No' ? ' selected' : '') + '>No battery</option></select></label></div>' },
      { name: 'Notes', label: 'Notes', type: 'textarea', rows: 2 }],
    actions: v && isBoat(v) ? [{ label: 'Remove boat', value: 'remove', danger: true }] : [],
    onOpen: form => {
      wireBrandItem(form, 'Boat');
      const mb = form.elements.MotorBrand;
      wireCombo(mb, { options: brandList, noun: 'brand', empty: 'No brands yet — type one to add it' });
      const box = $('#powerBox', form), ty = form.elements.BoatType;
      ty.addEventListener('change', () => { box.hidden = ty.value !== 'Power'; });
      const orig = form.onsubmit;
      form.onsubmit = async e => {
        e.preventDefault();
        // every required field first (the confirm pop-ups below replace this form)
        if (!form.elements.Brand.value.trim()) { toast('Boat brand is required.', 'bad'); form.elements.Brand.focus(); return; }
        if (!form.elements.Model.value.trim()) { toast('Boat model is required.', 'bad'); form.elements.Model.focus(); return; }
        const power = ty.value === 'Power';
        const b = mb.value.trim(), size = form.elements.MotorSize.value.trim(), bat = form.elements.Battery.value;
        if (power && !b) { toast('Motor brand is required for a power boat.', 'bad'); mb.focus(); return; }
        if (power && !size) { toast('Motor size is required for a power boat.', 'bad'); form.elements.MotorSize.focus(); return; }
        if (power && !bat) { toast('Say whether the motor has a battery.', 'bad'); form.elements.Battery.focus(); return; }
        if (!form.reportValidity()) return;
        const bm = await checkBrandItem(form, 'Boat', ['Brand', 'Model'], null, null, 'Boat');
        if (!bm) return;
        let motor = { MotorBrand: '', MotorSize: '', Battery: '' };
        if (power) {
          const known = brandList().find(x => lcs(x) === lcs(b));
          if (!known && !(await confirmBox('“' + esc(b) + '” isn’t in the brand list yet. Add it as a new brand?', 'Add brand'))) return;
          motor = { MotorBrand: known || b, MotorSize: size, Battery: bat };
        }
        picked = Object.assign({}, bm, motor);
        orig.call(form, e);
      };
    } });
  if (!r || r._action) return r;
  return Object.assign(r, picked || {});
}

route(/^admin\/boat\/([^/]+)$/, (id) => {
  if (!gearGuard()) return;
  const v = st().vehicles.find(x => x.VehicleID === id);
  if (!v) { location.hash = '#/admin'; return; }
  const ag = st().agencies.find(a => a.AgencyID === v.AgencyID) || {};
  const equip = st().large.filter(l => l.VehicleID === id);
  const row = (k, val) => val ? '<div class="row" style="padding:3px 0"><span class="muted" style="width:110px">' + k + '</span><b class="grow">' + esc(val) + '</b></div>' : '';
  setPage('🚤 ' + v.Name, '<div class="card">' + row('Type', v.BoatType ? v.BoatType + ' boat' : '—') + row('Owner', ag.Name || '—') + row('Brand', v.Brand) + row('Model', v.Model) +
      (v.BoatType === 'Power' ? row('Motor brand', v.MotorBrand) + row('Motor size', v.MotorSize) + row('Battery', v.Battery === 'Yes' ? 'Yes' : v.Battery === 'No' ? 'No' : '') : '') + row('Notes', v.Notes) +
      '<div class="btns" style="margin-top:10px"><button class="btn" id="editBoat">Edit</button><button class="btn danger" id="rmBoat">Remove</button></div></div>' +
    '<div class="small muted" style="margin:8px 2px">Boat check: inflation' + (v.BoatType === 'Power' ? ', tire inflation, fuel, oil' + (v.Battery === 'Yes' ? ', battery' : '') : '') + ', then every item below.</div>' +
    '<div class="section-title">Equipment stored in the boat <span><button class="btn small" id="bulkEq">Bulk add</button> <button class="btn small" id="addEq">+ Add</button></span></div><div class="list" data-sort-table="LargeEquipment">' +
    equip.map(l => '<div class="li static"><button class="linkbtn grow" style="text-align:left;color:inherit" data-eq="' + l.EquipID + '"><div class="t">' + esc(l.Name) + (Number(l.Qty) > 1 ? ' <span class="qty">× ' + esc(l.Qty) + '</span>' : '') + '</div>' + (l.Notes ? '<div class="s">' + esc(l.Notes) + '</div>' : '') + '</button>' + orderBtns('LargeEquipment', l.EquipID) + '</div>').join('') +
    (equip.length ? '' : '<div class="empty">No equipment yet. Add what’s kept in this boat: paddles, PFDs, throw bags, anchor, fire extinguisher…</div>') + '</div>',
  { back: '#/admin/agency/' + v.AgencyID });
  $('#editBoat').onclick = async () => {
    const r = await boatForm(v);
    if (!r) return;
    if (r._action === 'remove') { if (await removeRec('Vehicles', id, v.Name)) location.hash = '#/admin/agency/' + v.AgencyID; return; }
    if (await saveRec('Vehicles', Object.assign({ VehicleID: id, Kind: 'Boat' }, r))) render();
  };
  $('#rmBoat').onclick = async () => { if (await removeRec('Vehicles', id, v.Name)) location.hash = '#/admin/agency/' + v.AgencyID; };
  const eqFields = [{ name: 'Name', label: 'Item', required: true }, { name: 'Qty', label: 'Quantity', type: 'number', min: 1, inputmode: 'numeric' }, { name: 'Notes', label: 'Notes', type: 'textarea', rows: 2, help: 'Shown under the item during the boat check, e.g. where it’s stowed.' }];
  $('#addEq').onclick = async () => { const r = await formModal({ title: 'Add equipment', submit: 'Add', fields: eqFields, values: { Qty: 1 } }); if (r && await saveRec('LargeEquipment', Object.assign({ VehicleID: id, CompartmentID: '' }, r))) render(); };
  $('#bulkEq').onclick = () => bulkPrompt('Add equipment', 'One per line as <b>Name, qty</b> (qty optional), e.g.<br>PFD, 6<br>Throw bag, 2<br>Anchor', 'LargeEquipment', 'VehicleID', id);
  onClick('[data-eq]', async (e, b) => {
    const l = equip.find(x => x.EquipID === b.dataset.eq);
    const r = await formModal({ title: 'Equipment', values: l, fields: eqFields, actions: [{ label: 'Remove', value: 'remove', danger: true }] });
    if (!r) return;
    if (r._action === 'remove') { if (await removeRec('LargeEquipment', l.EquipID, l.Name)) render(); return; }
    if (await saveRec('LargeEquipment', Object.assign({ EquipID: l.EquipID }, r))) render();
  });
});
