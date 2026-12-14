/* Dive Team Inventory — scuba cylinders: hydrostatic tests and visual inspections */
'use strict';

const cylinders = () => (S.boot && S.boot.cylinders) || [];
const CYL_SOON_DAYS = 60;
const cylName = c => (c.tankNo ? '#' + c.tankNo + ' · ' : '') + 'SN ' + c.serial;
/** Sort by tank number (1, 2, … 10, then RT1, JC…), then serial. */
const cylSort = (a, b) => String(a.tankNo || '~').localeCompare(String(b.tankNo || '~'), undefined, { numeric: true }) || String(a.serial).localeCompare(String(b.serial));
/** Tank types are the ones already used on the team's cylinders (no preset list). */
const tankTypes = () => Array.from(new Set(cylinders().map(c => String(c.type || '').trim()).filter(Boolean))).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));

/** A test is good through the end of the month it comes due (same rule as the server). */
function cylDue(iso, months) {
  if (!/^\d{4}-\d\d-\d\d$/.test(String(iso || ''))) return '';
  const [y, m] = iso.split('-').map(Number);
  const end = new Date(y, m - 1 + months + 1, 0);
  return end.getFullYear() + '-' + String(end.getMonth() + 1).padStart(2, '0') + '-' + String(end.getDate()).padStart(2, '0');
}
function cylRecalc(c) {
  const st = settings();
  c.hydroDue = cylDue(c.lastHydro, (Number(c.hydroYears) || st.hydroYears || 5) * 12);
  c.visualDue = cylDue(c.lastVisual, st.visualMonths || 12);
  return c;
}
/** 'fail' | 'overdue' | 'soon' | 'ok' | 'none' for one test. */
function dueState(due, result) {
  if (result === 'Fail') return 'fail';
  if (!due) return 'none';
  const days = (new Date(due + 'T23:59:59') - new Date()) / 864e5;
  return days < 0 ? 'overdue' : days <= CYL_SOON_DAYS ? 'soon' : 'ok';
}
function cylState(c) {
  const h = dueState(c.hydroDue, c.hydroResult), v = dueState(c.visualDue, c.visualResult);
  if (c.status === 'Condemned') return 'condemned';
  if (h === 'fail' || v === 'fail' || c.status === 'Out of service') return 'fail';
  if (h === 'overdue' || v === 'overdue' || h === 'none' || v === 'none') return 'overdue';
  if (h === 'soon' || v === 'soon') return 'soon';
  return 'ok';
}
function dueChip(due, result, label) {
  const s = dueState(due, result);
  if (s === 'fail') return '<span class="chip bad">' + label + ' failed</span>';
  if (s === 'none') return '<span class="chip warn">' + label + ' — no date</span>';
  if (s === 'overdue') return '<span class="chip bad">' + label + ' overdue</span>';
  if (s === 'soon') return '<span class="chip warn">' + label + ' due ' + fmtDate(due) + '</span>';
  return '<span class="chip good">' + label + ' OK</span>';
}
const cylStateChip = c => ({ fail: '<span class="chip bad">Out of service</span>', condemned: '<span class="chip bad">Condemned</span>', overdue: '<span class="chip bad">Overdue</span>',
  soon: '<span class="chip warn">Due soon</span>', ok: '<span class="chip good">In service</span>' })[cylState(c)];
const cylWhere = c => { const v = st().vehicles.find(x => x.VehicleID === c.vehicleId); return [v && v.Name, c.location].filter(Boolean).join(' · '); };

/** Shows a logged test straight away, before it uploads. */
function applyCylLocal(op) {
  const c = cylinders().find(x => x.id === op.cylId); if (!c) return;
  const last = op.test === 'Hydro' ? 'lastHydro' : 'lastVisual', res = op.test === 'Hydro' ? 'hydroResult' : 'visualResult';
  const nk = op.test === 'Hydro' ? 'lastHydroNotes' : 'lastVisualNotes';
  if (!c[last] || c[last] <= op.date) {
    c[last] = op.date; c[res] = op.result;
    if (!op.noChange) c[nk] = op.notes || '';
    if (c.status !== 'Condemned') c.status = c.hydroResult === 'Fail' || c.visualResult === 'Fail' ? 'Out of service' : 'In service';
    cylRecalc(c);
  }
}

/* ---------- list ---------- */
route(/^cyl$/, (q) => {
  let filter = (q && q.f) || 'all', search = '';
  const draw = () => {
    const all = cylinders().map(cylRecalc).sort(cylSort);
    const counts = { all: all.length, due: all.filter(c => ['soon', 'overdue'].includes(cylState(c))).length, fail: all.filter(c => ['fail', 'condemned'].includes(cylState(c))).length };
    const t = search.toLowerCase();
    const shown = all.filter(c => (filter === 'all' || (filter === 'due' ? ['soon', 'overdue'].includes(cylState(c)) : ['fail', 'condemned'].includes(cylState(c)))) &&
      (!t || ['#' + (c.tankNo || ''), c.serial, c.type, c.owner, c.make, c.color, c.valve, cylWhere(c)].join(' ').toLowerCase().includes(t)));
    setPage('Scuba cylinders',
      (isAdmin() ? '<div class="btns" style="margin-bottom:10px"><button class="btn primary" id="cyAdd">+ Add cylinder</button><button class="btn" id="cyBulk">Add several</button><button class="btn" id="cyPrint">Print list</button><button class="btn" id="cyTypes">Tank types</button><button class="btn" id="cyImport">Import file</button></div>' : '') +
      '<div class="tabs"><button data-f="all" class="' + (filter === 'all' ? 'on' : '') + '">All (' + counts.all + ')</button><button data-f="due" class="' + (filter === 'due' ? 'on' : '') + '">Due / overdue (' + counts.due + ')</button><button data-f="fail" class="' + (filter === 'fail' ? 'on' : '') + '">Failed (' + counts.fail + ')</button></div>' +
      '<input type="search" id="cySearch" placeholder="Search tank #, serial, type, make, color" value="' + esc(search) + '" style="margin-bottom:10px">' +
      '<div class="list">' + shown.map(c => '<a class="li" href="#/cyl/' + encodeURIComponent(c.id) + '"><span style="font-size:22px">🫧</span><div class="grow"><div class="t">' + esc(cylName(c)) + '</div>' +
        '<div class="s">' + [c.type, c.color, c.owner, cylWhere(c)].filter(Boolean).map(esc).join(' · ') + (c.status === 'Out of service' || c.status === 'Condemned' ? ' · <b style="color:var(--bad)">' + esc(c.status) + '</b>' : '') + '</div>' +
        '<div class="s" style="margin-top:4px;display:flex;gap:4px;flex-wrap:wrap">' + dueChip(c.hydroDue, c.hydroResult, 'Hydro') + dueChip(c.visualDue, c.visualResult, 'Visual') + '</div></div><span class="chev">›</span></a>').join('') +
      (shown.length ? '' : '<div class="empty">' + (all.length ? 'No cylinders match.' : 'No cylinders yet.' + (isAdmin() ? ' Tap + Add cylinder or Add several.' : ' An admin adds them.')) + '</div>') + '</div>' +
      '<p class="small muted">Hydro test every ' + plural(settings().hydroYears || 5, 'year') + ', visual inspection every ' + plural(settings().visualMonths || 12, 'month') +
      ' (good through the end of the due month). “Due” means within ' + CYL_SOON_DAYS + ' days.</p>', { back: '#/', refreshable: true, keepScroll: true });
    onClick('[data-f]', (e, b) => { filter = b.dataset.f; draw(); });
    const se = $('#cySearch'); se.oninput = e => { search = e.target.value; const pos = e.target.selectionStart; draw(); const n = $('#cySearch'); n.focus(); n.setSelectionRange(pos, pos); };
    if (isAdmin()) {
      $('#cyAdd').onclick = () => cylEdit(null);
      $('#cyBulk').onclick = cylBulkAdd;
      $('#cyPrint').onclick = () => cylPrint(shown);
      $('#cyTypes').onclick = cylTypesManager;
      $('#cyImport').onclick = cylImportFlow;
    }
  };
  draw();
});

function cylPrint(list) {
  const rows = list.map(c => '<tr><td>' + esc(c.tankNo || '') + '</td><td>' + esc(c.serial) + '</td><td>' + esc(c.type) + '</td><td>' + esc(c.color || '') + '</td><td>' + esc(c.owner) + '</td><td>' + esc(cylWhere(c)) + '</td><td>' + esc(fmtDate(c.lastHydro)) + ' ' + esc(c.hydroResult || '') +
    '</td><td>' + esc(fmtDate(c.hydroDue)) + '</td><td>' + esc(fmtDate(c.lastVisual)) + ' ' + esc(c.visualResult || '') + '</td><td>' + esc(fmtDate(c.visualDue)) + '</td><td>' + esc(c.status || '') + '</td></tr>').join('');
  const th = 'style="text-align:left;border-bottom:2px solid #000;padding:4px;font-size:11px"';
  $('#printRoot').innerHTML = '<div style="font-family:Arial,sans-serif;color:#000"><h2 style="margin:0 0 4px">' + esc(settings().appName) + ' — Scuba cylinders</h2><div style="font-size:11px;margin-bottom:8px">Printed ' + esc(fmtDT(new Date().toISOString())) + ' · ' + plural(list.length, 'cylinder') + '</div>' +
    '<table style="width:100%;border-collapse:collapse;font-size:11px"><tr><th ' + th + '>Tank #</th><th ' + th + '>Serial</th><th ' + th + '>Type</th><th ' + th + '>Color</th><th ' + th + '>Owner</th><th ' + th + '>Location</th><th ' + th + '>Last hydro</th><th ' + th + '>Hydro due</th><th ' + th + '>Last visual</th><th ' + th + '>Visual due</th><th ' + th + '>Status</th></tr>' +
    rows.replace(/<td>/g, '<td style="padding:4px;border-bottom:1px solid #ccc">') + '</table></div>';
  document.body.classList.add('printing');
  const done = () => { document.body.classList.remove('printing'); $('#printRoot').innerHTML = ''; window.removeEventListener('afterprint', done); };
  window.addEventListener('afterprint', done); setTimeout(() => window.print(), 200);
}

/* ---------- one cylinder ---------- */
route(/^cyl\/([^/]+)$/, (id) => {
  const c = cylinders().find(x => x.id === id);
  if (!c) { setPage('Cylinder', '<div class="empty card">This cylinder isn’t on the list. Sync and try again.</div>', { back: '#/cyl' }); return; }
  cylRecalc(c);
  const box = (label, test, last, result, due, help, notes) => '<div class="card"><div class="row"><div class="grow"><b>' + label + '</b><div class="small muted">' + help + '</div></div>' + dueChip(due, result, label.split(' ')[0]) + '</div>' +
    '<dl class="kv" style="margin:10px 0"><dt>Last</dt><dd>' + (last ? fmtDate(last) + ' · ' + (result === 'Fail' ? '<span style="color:var(--bad)">Failed</span>' : result === 'Pass' ? 'Passed' : 'from records') : 'No date recorded') + '</dd>' +
    '<dt>Next due</dt><dd>' + (due ? fmtDate(due) : '—') + '</dd>' + (notes ? '<dt>Notes</dt><dd style="font-weight:400;white-space:pre-wrap">' + esc(notes) + '</dd>' : '') + '</dl>' + (canLogCyl() ? '<button class="btn primary block" data-log="' + test + '">Log ' + label.toLowerCase() + '</button>' : '<div class="help">Only ' + esc((cylLeadCat() || {}).name || 'cylinder') + ' evaluators can log tests.</div>') + '</div>';
  const det = [['Tank #', c.tankNo], ['Serial', c.serial], ['Type', c.type], ['Make', c.make], ['Size', c.size && c.size + ' cu ft'], ['Pressure', c.pressure && c.pressure + ' psi'],
    ['DOT type', c.spec], ['Color', c.color], ['Valve', c.valve], ['Owner', c.owner], ['Location', cylWhere(c)]].filter(x => x[1]);
  setPage(cylName(c), '<div class="card"><div class="row"><div class="grow"><div style="font-size:20px;font-weight:700">' + esc(cylName(c)) + '</div><div class="small muted">' + [c.type, c.owner].filter(Boolean).map(esc).join(' · ') + '</div></div>' + cylStateChip(c) + '</div>' +
    '<dl class="kv small" style="margin-top:10px">' + det.map(x => '<dt>' + x[0] + '</dt><dd>' + esc(x[1]) + '</dd>').join('') + '</dl>' +
    (c.notes ? '<div class="small" style="margin-top:8px"><b>Notes:</b> ' + esc(c.notes) + '</div>' : '') + '</div>' +
    box('Hydro test', 'Hydro', c.lastHydro, c.hydroResult, c.hydroDue, 'Hydrostatic test, every ' + plural(Number(c.hydroYears) || settings().hydroYears || 5, 'year'), c.lastHydroNotes) +
    box('Visual inspection', 'Visual', c.lastVisual, c.visualResult, c.visualDue, 'Visual inspection (VIP), every ' + plural(settings().visualMonths || 12, 'month'), c.lastVisualNotes) +
    '<div class="section-title">History</div><div class="list" id="cyHist"><div class="empty">' + (navigator.onLine ? 'Loading…' : 'Available when online.') + '</div></div>' +
    (isAdmin() ? '<div class="btns"><button class="btn" id="cyEdit">Edit cylinder</button><button class="btn danger" id="cyRm">Remove</button></div>' : ''),
  { back: '#/cyl', refreshable: true });
  onClick('[data-log]', (e, b) => cylLog(c, b.dataset.log));
  if (isAdmin()) {
    $('#cyEdit').onclick = () => cylEdit(c);
    $('#cyRm').onclick = async () => {
      if (!needOnline() || !(await confirmBox('Remove cylinder <b>' + esc(cylName(c)) + '</b> from the list? Its test history stays in the sheet.', 'Remove', true))) return;
      try { await adminCall('cylRemove', { id: c.id }, 'Removed.'); location.hash = '#/cyl'; } catch (err) { /* shown */ }
    };
  }
  if (navigator.onLine !== false && apiConfigured()) {
    api('cylHistory', { id }).then(r => {
      const h = $('#cyHist'); if (!h) return;
      h.innerHTML = r.rows.length ? r.rows.map(l => '<div class="li static"><div class="grow"><div class="t">' + (l.Kind === 'Hydro' ? 'Hydro test' : 'Visual inspection') + ' · ' + fmtDate(l.TestDate) + '</div><div class="s">' +
        [l.Inspector && 'By ' + l.Inspector, l.NoChange === 'Yes' ? 'No changes' + (l.Notes ? ' — ' + l.Notes : '') : l.Notes, 'logged by ' + l.LoggedBy].filter(Boolean).map(esc).join(' · ') + '</div></div>' + (l.Result === 'Fail' ? '<span class="chip bad">Fail</span>' : '<span class="chip good">Pass</span>') + '</div>').join('')
        : '<div class="empty">No tests logged in the app yet.</div>';
    }).catch(() => { const h = $('#cyHist'); if (h) h.innerHTML = '<div class="empty">Couldn’t load history.</div>'; });
  }
});

async function cylLog(c, test) {
  const hydro = test === 'Hydro';
  const prevNotes = (hydro ? c.lastHydroNotes : c.lastVisualNotes) || '';
  const prevDate = hydro ? c.lastHydro : c.lastVisual;
  let result = '', mode = prevNotes ? '' : 'new';
  const v = await formModal({ title: (hydro ? 'Hydro test' : 'Visual inspection') + ' — ' + cylName(c), submit: 'Save',
    values: { date: todayISO(), inspector: hydro ? '' : me().name },
    fields: [{ type: 'html', html: '<div class="f"><span style="display:block;font-size:13.5px;font-weight:600;color:var(--muted);margin-bottom:5px">Result *</span><div class="seg" id="cyRes"><button type="button" data-v="Pass" class="good">✓ Pass</button><button type="button" data-v="Fail" class="bad">✕ Fail</button></div></div>' },
      { name: 'date', label: (hydro ? 'Test date' : 'Inspection date') + (hydro ? ' (month/year stamped on the tank)' : ''), type: 'date', required: true },
      { name: 'inspector', label: hydro ? 'Test facility / technician' : 'Inspected by', placeholder: hydro ? 'e.g. Olympia Dive Shop' : '' },
      { type: 'html', html: prevNotes ? '<div class="f"><span style="display:block;font-size:13.5px;font-weight:600;color:var(--muted);margin-bottom:5px">Last ' + (hydro ? 'hydro' : 'visual') + ' notes' + (prevDate ? ' (' + esc(fmtDate(prevDate)) + ')' : '') + '</span>' +
        '<div class="lastnotes">' + esc(prevNotes) + '</div><div class="seg" id="cyNoteMode" style="margin-top:8px"><button type="button" data-m="same">No changes</button><button type="button" data-m="new">New notes</button></div></div>' : '' },
      { name: 'notes', label: prevNotes ? 'New notes (replace last time’s)' : 'Notes', type: 'textarea', rows: 3, placeholder: hydro ? 'e.g. new stamp 12 A 26' : 'e.g. VIP sticker applied, minor pitting at neck' }],
    onOpen: form => {
      $$('#cyRes button', form).forEach(b => b.onclick = () => { result = b.dataset.v; $$('#cyRes button', form).forEach(x => x.classList.toggle('on', x === b)); });
      form.querySelector('[name=date]').max = todayISO();
      const notesBox = form.querySelector('[name=notes]').closest('label');
      const paintMode = () => { $$('#cyNoteMode button', form).forEach(x => x.classList.toggle('on', x.dataset.m === mode)); notesBox.style.display = mode === 'new' ? '' : 'none'; };
      $$('#cyNoteMode button', form).forEach(b => b.onclick = () => { mode = b.dataset.m; paintMode(); if (mode === 'new') form.querySelector('[name=notes]').focus(); });
      paintMode();
      const orig = form.onsubmit;
      form.onsubmit = e => {
        if (!result) { e.preventDefault(); toast('Choose Pass or Fail.', 'bad'); return; }
        if (!mode) { e.preventDefault(); toast('Choose “No changes” or “New notes”.', 'bad'); return; }
        orig(e);
      };
    } });
  if (!v) return;
  const noChange = mode === 'same';
  if (result === 'Fail' && (noChange ? !prevNotes : !v.notes) && !(await confirmBox('Save a <b>failed</b> ' + (hydro ? 'hydro test' : 'visual inspection') + ' without a note about why?', 'Save anyway', true))) return;
  enqueue({ kind: 'cylLog', cylId: c.id, test, result, date: v.date, inspector: v.inspector, notes: noChange ? prevNotes : v.notes, noChange });
  render();
  if (!hydro && result === 'Pass') await hydroHeadsUp(c, v.date);
  toast(result === 'Fail' ? 'Saved — cylinder marked Out of service and Leads alerted.' : 'Saved.');
}

/** After a passed visual: tell the inspector if the bottle's hydro comes due within 12 months (or is overdue). */
async function hydroHeadsUp(c, visualDate) {
  const due = cylRecalc(Object.assign({}, c)).hydroDue;
  const from = /^\d{4}-\d\d-\d\d$/.test(String(visualDate || '')) ? visualDate : todayISO();
  const [y, m, d] = from.split('-').map(Number);
  const limit = new Date(y + 1, m - 1, d);
  const limitIso = limit.getFullYear() + '-' + String(limit.getMonth() + 1).padStart(2, '0') + '-' + String(limit.getDate()).padStart(2, '0');
  let title, msg;
  if (!due) { title = 'No hydro date on record'; msg = 'This bottle has no hydro test date in the app. Check the date stamped on the tank and have an admin add it.'; }
  else if (due < from) { title = 'Hydro is overdue'; msg = 'This bottle was due for hydro on'; }
  else if (due <= limitIso) { title = 'Hydro due within 12 months'; msg = 'This bottle is due for hydro within the next 12 months.'; }
  else return;
  await new Promise(resolve => {
    $('#modalRoot').innerHTML = '<div class="modal-back"><div class="modal" role="alertdialog" aria-labelledby="hhT"><h3 id="hhT">⚠️ ' + esc(title) + '</h3>' +
      '<div class="small muted" style="margin-bottom:8px">' + esc(cylName(c)) + (c.type ? ' · ' + esc(c.type) : '') + '</div>' +
      '<p style="margin:0 0 6px">' + esc(msg) + '</p>' +
      (due ? '<div style="font-size:22px;font-weight:700;margin:4px 0 14px">' + (due < from ? '' : 'Due: ') + esc(fmtDate(due)) + '</div>' : '') +
      '<div class="btns"><button class="btn primary block" data-ok>OK</button></div></div></div>';
    $('#modalRoot [data-ok]').onclick = () => { closeModal(); resolve(); };
    $('#modalRoot [data-ok]').focus();
  });
}

async function cylEdit(c) {
  if (!needOnline()) return;
  let typeVal = c ? c.type || '' : '';
  const owners = settings().owners || [];
  const r = await formModal({ title: c ? 'Edit ' + cylName(c) : 'Add cylinder', submit: c ? 'Save' : 'Add',
    values: c ? Object.assign({}, c) : { status: 'In service' },
    fields: [{ name: 'tankNo', label: 'Tank number', placeholder: 'the team’s number on the tank, e.g. 12' },
      { name: 'serial', label: 'Serial number', required: true, autocomplete: 'off' },
      { type: 'html', html: comboHtml('type', c ? c.type : '', 'Type of tank', 'Start typing, e.g. 80 Aluminum', false) },
      { name: 'make', label: 'Make', placeholder: 'e.g. Luxffer, Catalina' },
      { name: 'size', label: 'Size (cu ft)', inputmode: 'numeric' }, { name: 'pressure', label: 'Working pressure (psi)', inputmode: 'numeric' },
      { name: 'spec', label: 'DOT type', placeholder: 'e.g. 3AL, 3AA' }, { name: 'color', label: 'Color' }, { name: 'valve', label: 'Valve' },
      { name: 'owner', label: 'Owner', type: 'select', options: [['', '— choose —']].concat(owners.map(o => [o, o])) },
      { name: 'vehicleId', label: 'Vehicle', type: 'select', options: [['', '— not on a vehicle —']].concat(st().vehicles.map(v => [v.VehicleID, v.Name])) },
      { name: 'location', label: 'Location / notes on where it’s kept', placeholder: 'e.g. Station 31 fill room' },
      { name: 'lastHydro', label: 'Last hydro test date', type: 'date', help: 'Use the month/year stamped on the tank (any day of that month).' },
      { name: 'lastVisual', label: 'Last visual inspection date', type: 'date' },
      { name: 'hydroYears', label: 'Hydro interval in years (leave blank for the team default of ' + (settings().hydroYears || 5) + ')', type: 'number', min: 1, inputmode: 'numeric' },
      { name: 'status', label: 'Status', type: 'select', options: ['In service', 'Out of service', 'Condemned'] },
      { name: 'lastVisualNotes', label: 'Last visual inspection notes', type: 'textarea', rows: 2 },
      { name: 'lastHydroNotes', label: 'Last hydro test notes', type: 'textarea', rows: 2 },
      { name: 'notes', label: 'General notes about this cylinder', type: 'textarea', rows: 2 }],
    onOpen: form => {
      const ti = form.querySelector('[name=type]');
      wireCombo(ti, { options: tankTypes, noun: 'tank type', empty: 'No tank types yet — type one to add it' });
      const orig = form.onsubmit;
      form.onsubmit = e => { typeVal = ti.value.trim(); orig(e); };
    } });
  if (!r) return;
  const known = tankTypes().find(t => t.toLowerCase() === typeVal.toLowerCase());
  r.type = known || typeVal;
  try {
    const x = await adminCall('cylSave', { cyl: Object.assign({ id: c ? c.id : '' }, r) }, c ? 'Saved.' : 'Cylinder added.');
    location.hash = '#/cyl/' + encodeURIComponent(x.cyl.id); render();
  } catch (err) { /* shown */ }
}

/** Dates in a pasted list: 2024-03-15, 3/15/2024, 3/2024 or 03/24 (month/year as stamped on the tank). */
function parseCylDate(s) {
  s = String(s || '').trim(); if (!s) return '';
  let m;
  if ((m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/))) return m[1] + '-' + m[2].padStart(2, '0') + '-' + m[3].padStart(2, '0');
  if ((m = s.match(/^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{2,4})$/))) { const y = m[3].length === 2 ? '20' + m[3] : m[3]; return y + '-' + m[1].padStart(2, '0') + '-' + m[2].padStart(2, '0'); }
  if ((m = s.match(/^(\d{1,2})[\/\-.](\d{2}|\d{4})$/))) { const y = m[2].length === 2 ? '20' + m[2] : m[2]; return y + '-' + m[1].padStart(2, '0') + '-01'; }
  return null;
}

async function cylBulkAdd() {
  if (!needOnline()) return;
  const r = await formModal({ title: 'Add several cylinders', submit: 'Add all', fields: [{ name: 'lines', label: 'One per line: Serial, Type, Last hydro, Last visual, Owner', type: 'textarea', rows: 9,
    help: 'Only the serial is required. Dates can be 3/2024 (as stamped), 03/24, 3/15/2024 or 2024-03-15. Paste straight from a spreadsheet (tabs work too). e.g.<br>AL80-11234, Aluminum 80, 3/2022, 1/15/2026, LFD' }] });
  if (!r) return;
  const rows = [], bad = [];
  r.lines.split(/\r?\n/).map(l => l.trim()).filter(Boolean).forEach(l => {
    const p = l.split(/\s*[,\t;]\s*/);
    const h = parseCylDate(p[2]), v = parseCylDate(p[3]);
    if (!p[0] || h === null || v === null) { bad.push(l); return; }
    rows.push({ serial: p[0], type: p[1] || '', lastHydro: h, lastVisual: v, owner: p[4] || '' });
  });
  if (!rows.length) { toast('Nothing to add — check the format.', 'bad'); return; }
  try {
    const x = await adminCall('cylBulk', { rows });
    const skipped = x.skipped.concat(bad.map(l => l + ' — couldn’t read the dates'));
    if (skipped.length) await formModal({ title: 'Added ' + x.added + ' of ' + (rows.length + bad.length), submit: '', intro: 'Not added:<br>' + skipped.map(esc).join('<br>') });
    else toast('Added ' + plural(x.added, 'cylinder') + '.');
    render();
  } catch (err) { /* shown */ }
}

/* ---------- tank types: rename / merge ---------- */
async function cylTypesManager() {
  const counts = {}; cylinders().forEach(c => { const t = String(c.type || '').trim(); if (t) counts[t] = (counts[t] || 0) + 1; });
  const types = tankTypes();
  const r = await formModal({ title: 'Tank types', submit: '', intro: types.length ? 'These come from your cylinders — only types you’ve used are listed. Tap one to rename it on every cylinder; rename to another type’s name to merge them. New types are added from a cylinder’s Type field.' : 'No tank types yet. They’re added when you type one on a cylinder.',
    fields: [{ type: 'html', html: '<div class="list">' + types.map(t => '<button type="button" class="li" data-ttype="' + esc(t) + '"><div class="grow"><div class="t">' + esc(t) + '</div><div class="s">' + plural(counts[t], 'cylinder') + '</div></div><span class="chev">›</span></button>').join('') + '</div>' }],
    onOpen: form => onClick('[data-ttype]', async (e, b) => {
      const from = b.dataset.ttype;
      closeModal();
      const x = await formModal({ title: 'Rename tank type', values: { to: from }, intro: 'Applies to all ' + plural(counts[from], 'cylinder') + ' of this type.', fields: [{ name: 'to', label: 'Tank type', required: true }] });
      if (!x || x.to === from || !needOnline()) return;
      try { const y = await adminCall('cylRenameType', { from, to: x.to }); toast('Renamed on ' + plural(y.changed, 'cylinder') + '.'); render(); } catch (err) { /* shown */ }
    }, form) });
}

/* ---------- import from a spreadsheet (CSV) ---------- */
function parseCsv(text) {
  const rows = []; let row = [], cell = '', q = false;
  text = text.replace(/^﻿/, '');
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) { if (ch === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += ch; continue; }
    if (ch === '"') q = true;
    else if (ch === ',' || ch === '\t') { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') { if (ch === '\r' && text[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; }
    else cell += ch;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows.filter(r => r.some(c => String(c).trim()));
}

/** Column names the importer understands — the team's cylinder log and the app's own columns both work. */
const CYL_COLS = {
  tankNo: ['tank number', 'tank #', 'tank no', 'tank'], serial: ['s/n', 'sn', 'serial', 'serial number'], type: ['tank type'],
  lastVisual: ['visual inspection', 'last visual', 'visual', 'visual date'], lastHydro: ['hydro', 'last hydro', 'hydro date', 'hydro test'],
  pressure: ['pressure', 'working pressure'], size: ['size', 'size (cu ft)'], make: ['make', 'manufacturer'], spec: ['type', 'dot type', 'dot'],
  color: ['color', 'colour'], valve: ['valve'], lastVisualNotes: ['note', 'notes', 'last visual notes', 'visual notes'], lastHydroNotes: ['hydro notes', 'last hydro notes'],
  notes: ['general notes'], status: ['status'], owner: ['owner'], location: ['location']
};

function cylRowsFromCsv(text) {
  const grid = parseCsv(text);
  if (grid.length < 2) throw new Error('That file has no rows.');
  const head = grid[0].map(h => String(h).trim().toLowerCase());
  const idx = {};
  Object.keys(CYL_COLS).forEach(k => { const i = head.findIndex(h => CYL_COLS[k].includes(h)); if (i >= 0) idx[k] = i; });
  if (idx.serial === undefined) throw new Error('Couldn’t find a serial number column (S/N or Serial).');
  const out = [], problems = [], seen = {};
  grid.slice(1).forEach((r, n) => {
    const g = k => idx[k] === undefined ? '' : String(r[idx[k]] === undefined ? '' : r[idx[k]]).replace(/\s+/g, ' ').trim();
    const serial = g('serial'); if (!serial) return;
    const line = 'Row ' + (n + 2) + ' (' + serial + ')';
    if (seen[serial.toLowerCase()]) { problems.push(line + ': same serial as row ' + seen[serial.toLowerCase()] + ' — skipped'); return; }
    seen[serial.toLowerCase()] = n + 2;
    const dead = r.some(c => String(c).trim().toUpperCase() === 'DEADLINED');
    const rec = { serial };
    ['tankNo', 'type', 'pressure', 'size', 'make', 'spec', 'color', 'valve', 'lastVisualNotes', 'lastHydroNotes', 'notes', 'owner', 'location'].forEach(k => { const v = g(k); if (v && v.toUpperCase() !== 'DEADLINED') rec[k] = v; });
    ['lastVisual', 'lastHydro'].forEach(k => {
      const v = g(k); if (!v || /^(na|n\/a|deadlined|-)$/i.test(v)) return;
      const d = parseCylDate(v);
      if (d === null) problems.push(line + ': couldn’t read ' + (k === 'lastHydro' ? 'hydro' : 'visual') + ' date “' + v + '” — left blank'); else rec[k] = d;
    });
    const st = g('status');
    rec.status = dead ? 'Out of service' : ['In service', 'Out of service', 'Condemned'].find(x => x.toLowerCase() === st.toLowerCase()) || '';
    if (dead && !rec.notes) rec.notes = 'DEADLINED';
    if (!rec.type && rec.size) rec.type = (rec.size + ' ' + (/^3aa/i.test(rec.spec || '') ? 'Steel' : /^3al/i.test(rec.spec || '') ? 'Aluminum' : '')).trim();
    if (!rec.status) delete rec.status;
    out.push(rec);
  });
  return { rows: out, problems };
}

async function cylImportFlow() {
  if (!needOnline()) return;
  let parsed = null;
  const v = await formModal({ title: 'Import cylinders', submit: 'Read file',
    intro: 'Choose a CSV file (in Google Sheets or Excel: File → Download / Save as → CSV). Columns are matched by name: Tank Number, S/N, Visual Inspection, Hydro, Pressure, Size, Make, Type (DOT), Color, Valve, Note — plus Tank Type, General Notes, Status, Owner if present. ' +
      'New serial numbers are added. Serials already in the app get their details filled in, and their dates and notes only move forward if the file’s date is newer.',
    fields: [{ type: 'html', html: '<label class="f"><span>CSV file</span><input type="file" id="cyFile" accept=".csv,text/csv,text/plain"></label>' }],
    onOpen: form => {
      const orig = form.onsubmit;
      form.onsubmit = async e => {
        e.preventDefault();
        const f = $('#cyFile', form).files[0];
        if (!f) { toast('Choose a file.', 'bad'); return; }
        if (/\.xlsx?$/i.test(f.name)) { toast('Save the spreadsheet as CSV first (File → Download → CSV).', 'bad'); return; }
        try { parsed = cylRowsFromCsv(await f.text()); } catch (err) { toast(err.message, 'bad'); return; }
        orig(e);
      };
    } });
  if (!v || !parsed) return;
  const known = new Set(cylinders().map(c => String(c.serial).toLowerCase()));
  const nNew = parsed.rows.filter(r => !known.has(r.serial.toLowerCase())).length;
  const out = parsed.rows.filter(r => r.status === 'Out of service').length;
  const types = {}; parsed.rows.forEach(r => { if (r.type) types[r.type] = (types[r.type] || 0) + 1; });
  const ok = await formModal({ title: 'Ready to import', submit: 'Import ' + plural(parsed.rows.length, 'cylinder'),
    intro: '<b>' + nNew + '</b> new · <b>' + (parsed.rows.length - nNew) + '</b> already in the app (will be updated)' + (out ? ' · <b>' + out + '</b> out of service' : '') +
      '<div style="margin-top:8px">Tank types: ' + Object.keys(types).sort((a, b) => a.localeCompare(b, undefined, { numeric: true })).map(t => esc(t) + ' (' + types[t] + ')').join(', ') + '</div>' +
      (parsed.problems.length ? '<div class="lastfound" style="margin-top:10px"><b class="h">Check these</b>' + parsed.problems.map(esc).join('<br>') + '</div>' : ''),
    fields: [] });
  if (!ok) return;
  toast('Importing…');
  try {
    const x = await adminCall('cylImport', { rows: parsed.rows });
    if (x.skipped.length) await formModal({ title: 'Imported ' + (x.added + x.updated) + ' of ' + parsed.rows.length, submit: '', intro: 'Not imported:<br>' + x.skipped.map(esc).join('<br>') });
    else toast('Done — ' + x.added + ' added, ' + x.updated + ' updated.');
    render();
  } catch (err) { /* shown */ }
}
