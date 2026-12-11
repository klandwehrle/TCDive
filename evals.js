/* Dive Team Inventory — skills evaluations (check sheets) */
'use strict';

const EVAL_ORG = ['Thurston County Dive Rescue', 'Rope Rescue Training'];
const evalForms = () => (S.boot && S.boot.evalForms) || [];
const evaluators = () => (S.boot && S.boot.evaluators) || [];
const thisYear = () => String(new Date().getFullYear());
const evalStatusOrder = { Approved: 3, Pending: 2, Returned: 1 };

/** My record for a form in a year (approved wins, then pending, then sent back). */
function myEval(formId, year) {
  return ((S.boot && S.boot.myEvals) || []).filter(e => e.formId === formId && e.year === year)
    .sort((a, b) => (evalStatusOrder[b.status] || 0) - (evalStatusOrder[a.status] || 0) || String(b.submittedAt).localeCompare(String(a.submittedAt)))[0] || null;
}

/** Shows a submitted evaluation straight away, before it uploads. */
function applyEvalLocal(op) {
  if (!S.boot) return;
  const list = S.boot.myEvals = S.boot.myEvals || [];
  const form = evalForms().find(f => f.id === op.formId) || {};
  const lead = evaluators().find(x => x.email === op.leadEmail) || { name: op.leadEmail };
  const rec = { id: op.evalId, formId: op.formId, form: form.title, year: op.date.slice(0, 4), date: op.date, member: me().name, memberEmail: me().email,
    lead: lead.name, leadEmail: op.leadEmail, results: op.results, comments: op.comments, status: 'Pending', submittedAt: op.queuedAt || new Date().toISOString(),
    snapshot: form, pending: true };
  const i = list.findIndex(e => e.id === op.evalId);
  if (i >= 0) { if (list[i].status !== 'Approved') list[i] = Object.assign(list[i], rec); } else list.push(rec);
}

function evalChip(e) {
  if (!e) return '<span class="chip warn">Required</span>';
  if (e.status === 'Approved') return '<span class="chip good">✓ ' + ddmmyy(e.decidedAt || e.date) + '</span>';
  if (e.status === 'Returned') return '<span class="chip bad">Sent back</span>';
  return '<span class="chip warn">Waiting for approval</span>';
}

/* ---------- the paper-style sheet (used on screen, for printing and for the PDF) ---------- */
let logoDataUrl = '';
async function evalLogo() {
  if (logoDataUrl) return logoDataUrl;
  try {
    const blob = await (await fetch(new URL('icons/logo-tcdr.png', appBase()).href)).blob();
    logoDataUrl = await new Promise(res => { const fr = new FileReader(); fr.onload = () => res(fr.result); fr.readAsDataURL(blob); });
  } catch (e) { logoDataUrl = ''; }
  return logoDataUrl;
}

function evalSheetHtml(e, logo) {
  const f = e.snapshot || evalForms().find(x => x.id === e.formId) || { skills: [] };
  const B = 'border:1px solid #000;', cell = 'padding:5px 7px;font-size:11px;vertical-align:top;', sc = 'font-variant:small-caps;font-weight:bold;';
  const mark = (want, got) => '<td style="' + B + 'width:44px;text-align:center;font-size:15px;font-weight:bold;' + (got === want ? (want === 'Pass' ? 'color:#0a6b33;' : 'color:#b42318;') : '') + '">' + (got === want ? '✔' : '') + '</td>';
  const line = (label, val, w) => '<td style="padding:2px 6px 2px 0;font-weight:bold;font-size:13px;white-space:nowrap">' + label + '</td><td style="border-bottom:1px solid #000;font-size:13px;padding:2px 4px;width:' + w + '">' + esc(val) + '</td>';
  const approved = e.status === 'Approved';
  const leadSign = approved ? esc(e.decidedBy || e.lead) + '<div style="font-size:9.5px;color:#333">Approved in app</div>' : '<span style="color:#9a5b00">' + (e.status === 'Returned' ? 'Sent back' : 'Awaiting approval') + ' — ' + esc(e.lead) + '</span>';
  return '<div class="evalsheet" style="font-family:\'Times New Roman\',Times,serif;color:#000;background:#fff;max-width:7.6in;margin:0 auto;padding:6px 4px">' +
    '<table style="width:100%;border-collapse:collapse;border-bottom:3px solid #000;margin-bottom:8px"><tr>' +
    '<td style="width:96px;padding-bottom:6px">' + (logo !== null ? '<img src="' + esc(logo || 'icons/logo-tcdr.png') + '" alt="" style="width:88px;height:auto;display:block">' : '') + '</td>' +
    '<td style="text-align:center;font-size:17px;' + sc + 'line-height:1.25">' + esc(EVAL_ORG[0]) + '<br>' + esc(EVAL_ORG[1]) + '</td><td style="width:96px"></td></tr></table>' +
    '<div style="font-weight:bold;font-size:13px;margin:6px 0">' + esc(f.heading || f.title) + '</div>' +
    '<table style="width:100%;border-collapse:collapse;margin-bottom:8px"><tr>' + line('Candidate:', e.member, '45%') + '<td style="width:30px"></td>' + line('Date:', ddmmyy(e.date), '30%') + '</tr></table>' +
    '<table style="width:100%;border-collapse:collapse;' + B + '">' +
    '<tr><td style="' + B + cell + 'width:36%"><span style="' + sc + '">Standard:</span> ' + esc(f.standard) + '</td><td style="' + B + cell + '"><span style="' + sc + '">Task:</span> ' + esc(f.task) + '</td></tr>' +
    '<tr><td colspan="2" style="' + B + cell + '"><span style="' + sc + '">Performance Outcome:</span> ' + esc(f.outcome) + '</td></tr>' +
    '<tr><td colspan="2" style="' + B + cell + '"><span style="' + sc + '">Conditions:</span> ' + esc(f.conditions) + '</td></tr></table>' +
    '<table style="width:100%;border-collapse:collapse;' + B + 'border-top:0">' +
    '<tr><td colspan="2" style="' + B + 'text-align:center;font-weight:bold;font-size:13px;padding:4px">' + esc(f.testName) + '</td>' +
    '<td colspan="2" style="' + B + 'text-align:center;font-size:9px;font-weight:bold;padding:2px">TEST<div style="display:flex;justify-content:space-around;font-size:10.5px;margin-top:2px"><span>Pass</span><span>Fail</span></div></td></tr>' +
    (f.skills || []).map((s, i) => '<tr><td style="' + B + cell + 'width:28px;text-align:center">' + (i + 1) + '.</td><td style="' + B + cell + '">' + esc(s) + '</td>' +
      mark('Pass', (e.results || [])[i]) + mark('Fail', (e.results || [])[i]) + '</tr>').join('') + '</table>' +
    '<div style="margin-top:12px;font-weight:bold;font-size:13px">Evaluator/Candidate Comments:</div>' +
    '<div style="border-bottom:1px solid #000;min-height:20px;font-size:12px;padding:3px 2px;white-space:pre-wrap">' + esc(e.comments || '') + '</div>' +
    (e.leadNote && approved ? '<div style="border-bottom:1px solid #000;font-size:12px;padding:3px 2px"><b>Lead:</b> ' + esc(e.leadNote) + '</div>' : '') +
    '<table style="width:100%;border-collapse:collapse;margin-top:22px;font-size:12.5px"><tr>' +
    '<td style="border-bottom:1px solid #000;width:34%;padding:2px 4px;vertical-align:bottom">' + leadSign + '</td><td style="width:2%"></td>' +
    '<td style="border-bottom:1px solid #000;width:13%;padding:2px 4px;vertical-align:bottom">' + (approved ? ddmmyy(e.decidedAt) : '') + '</td><td style="width:2%"></td>' +
    '<td style="border-bottom:1px solid #000;width:32%;padding:2px 4px;vertical-align:bottom">' + esc(e.member) + '<div style="font-size:9.5px;color:#333">Submitted in app</div></td><td style="width:2%"></td>' +
    '<td style="border-bottom:1px solid #000;width:13%;padding:2px 4px;vertical-align:bottom">' + ddmmyy(e.submittedAt || e.date) + '</td></tr>' +
    '<tr style="font-weight:bold;text-align:center"><td>Evaluator (Print &amp; Sign)</td><td></td><td>Date</td><td></td><td>Candidate</td><td></td><td>Date</td></tr></table>' +
    '<div style="margin-top:14px;font-size:9px;color:#555;text-align:right">Form ' + esc(f.version || '') + ' · Record ' + esc(e.id) + ' · Dates dd/mm/yy</div></div>';
}

function printSheets(htmls) {
  const root = $('#printRoot');
  root.innerHTML = htmls.map((h, i) => '<div style="' + (i ? 'page-break-before:always;break-before:page;' : '') + '">' + h + '</div>').join('');
  document.body.classList.add('printing');
  const done = () => { document.body.classList.remove('printing'); root.innerHTML = ''; window.removeEventListener('afterprint', done); };
  window.addEventListener('afterprint', done);
  setTimeout(() => window.print(), 300);
}

/* ---------- member: list ---------- */
const isEvaluator = () => evaluators().some(x => x.email === me().email);

route(/^evals$/, (q) => {
  const y = thisYear();
  const approve = (S.boot.toApprove || []).slice().sort((a, b) => String(a.submittedAt).localeCompare(String(b.submittedAt)));
  const lead = isEvaluator() || approve.length;
  const tab = lead && q && q.tab === 'approve' ? 'approve' : 'mine';
  const done = evalForms().filter(f => (myEval(f.id, y) || {}).status === 'Approved').length;
  const tabs = lead ? '<div class="tabs noprint"><button data-tab="mine" class="' + (tab === 'mine' ? 'on' : '') + '">My evaluations</button>' +
    '<button data-tab="approve" class="' + (tab === 'approve' ? 'on' : '') + '">Pending approval' + (approve.length ? ' <span class="badge">' + approve.length + '</span>' : '') + '</button></div>' : '';
  const approveHtml = approve.length ? '<div class="list">' + approve.map(e => {
      const fails = (e.results || []).filter(x => x === 'Fail').length;
      return '<a class="li" href="#/evals/approve/' + encodeURIComponent(e.id) + '"><div class="grow"><div class="t">' + esc(e.member) + ' — ' + esc(e.form) + '</div><div class="s">Evaluated ' + ddmmyy(e.date) + ' · ' +
        ((e.results || []).length - fails) + ' pass, ' + fails + ' fail · submitted ' + fmtDT(e.submittedAt) + '</div></div><span class="chip warn">Review</span><span class="chev">›</span></a>';
    }).join('') + '</div><p class="small muted">Members who pick you as their lead show up here. Open one to approve it or send it back with a note.</p>'
    : '<div class="empty card">Nothing waiting for your approval. When a member picks you as the lead on an evaluation, it shows up here.</div>';
  const mineHtml = '<div class="section-title"><span>Required evaluations — ' + y + '</span><span class="chip' + (done === evalForms().length && done ? ' good' : '') + '">' + done + ' of ' + evalForms().length + '</span></div>' +
    '<div class="list">' + evalForms().map(f => {
      const e = myEval(f.id, y);
      const sub = !e ? plural(f.skills.length, 'skill') : e.status === 'Approved' ? 'Approved by ' + esc(e.decidedBy || e.lead) :
        e.status === 'Returned' ? 'Sent back by ' + esc(e.decidedBy || e.lead) + (e.leadNote ? ': ' + esc(e.leadNote) : '') : 'Waiting for ' + esc(e.lead) + ' to approve in the app' + (e.pending ? ' · uploads when you have signal' : '');
      return '<a class="li" href="#/evals/do/' + encodeURIComponent(f.id) + '"><div class="grow"><div class="t">' + esc(f.title) + '</div><div class="s">' + sub + '</div></div>' + evalChip(e) + '<span class="chev">›</span></a>';
    }).join('') + (evalForms().length ? '' : '<div class="empty">No evaluation forms yet.</div>') + '</div>' +
    '<p class="small muted">All ' + evalForms().length + ' evaluations are required every year. Fill one in with your lead, mark each skill Pass or Fail, pick the lead and submit — it goes to their Pending approval tab in the app.</p>';
  setPage('Skills evaluations', tabs + (tab === 'approve' ? approveHtml : mineHtml) +
    (isAdmin() ? '<div class="btns" style="margin-top:12px"><a class="btn" href="#/evals/year/' + y + '">All members by year</a><a class="btn" href="#/admin/evalforms">Edit forms</a></div>' : ''),
  { back: '#/', refreshable: true });
  onClick('[data-tab]', (e, b) => { location.replace('#/evals' + (b.dataset.tab === 'approve' ? '?tab=approve' : '')); });
});

/* ---------- member: fill in ---------- */
route(/^evals\/do\/([^/]+)$/, (formId, q) => {
  const f = evalForms().find(x => x.id === formId);
  if (!f) { location.replace('#/evals'); return; }
  const y = thisYear();
  const existing = myEval(formId, y);
  if (existing && existing.status === 'Approved') { location.replace('#/evals/view/' + encodeURIComponent(existing.id)); return; }
  if (existing && existing.status === 'Pending' && !(q && q.edit)) {
    setPage(f.title, '<div class="lastfound"><b class="h">Waiting for ' + esc(existing.lead) + ' to approve</b>Submitted ' + fmtDT(existing.submittedAt) + '. ' +
      (existing.pending ? 'It uploads when this phone has signal.' : 'It’s in their Pending approval tab in the app.') + '</div>' +
      '<div class="card" style="padding:8px">' + evalSheetHtml(existing, '') + '</div>' +
      '<div class="btns"><a class="btn" href="#/evals/do/' + encodeURIComponent(formId) + '?edit=1">Change and resubmit</a></div>', { back: '#/evals' });
    return;
  }
  const key = 'eval:' + formId;
  const d = S.drafts[key] || (S.drafts[key] = existing ? { results: existing.results.slice(), comments: existing.comments || '', lead: existing.leadEmail, date: existing.date }
    : { results: f.skills.map(() => ''), comments: '', lead: '', date: todayISO() });
  if (d.results.length !== f.skills.length) d.results = f.skills.map((s, i) => d.results[i] || '');
  const leads = evaluators().filter(x => x.email !== me().email);
  const draw = () => {
    const done = d.results.filter(Boolean).length;
    setPage(f.title, (existing && existing.status === 'Returned' ? '<div class="err-msg"><b>Sent back by ' + esc(existing.decidedBy || existing.lead) + ':</b> ' + esc(existing.leadNote) + '</div>' : '') +
      '<div class="card small"><div style="font-weight:700;margin-bottom:6px">' + esc(f.heading) + '</div>' +
      '<div><b>Standard:</b> ' + esc(f.standard) + '</div><div><b>Task:</b> ' + esc(f.task) + '</div><div><b>Performance outcome:</b> ' + esc(f.outcome) + '</div><div><b>Conditions:</b> ' + esc(f.conditions) + '</div></div>' +
      '<div class="section-title"><span>' + esc(f.testName || 'Skills') + '</span><span>' + done + ' of ' + f.skills.length + '</span></div>' +
      '<div class="ck">' + f.skills.map((s, i) => '<div class="evrow' + (d.results[i] ? ' r-' + d.results[i] : '') + '" id="sk-' + i + '"><div class="grow"><b>' + (i + 1) + '.</b> ' + esc(s) + '</div>' +
        '<div class="seg evseg" data-i="' + i + '"><button type="button" data-v="Pass" class="good' + (d.results[i] === 'Pass' ? ' on' : '') + '">Pass</button><button type="button" data-v="Fail" class="bad' + (d.results[i] === 'Fail' ? ' on' : '') + '">Fail</button></div></div>').join('') + '</div>' +
      '<label class="f"><span>Evaluation date</span><input type="date" id="evDate" value="' + esc(d.date) + '" max="' + todayISO() + '"></label>' +
      '<label class="f"><span>Evaluator / candidate comments</span><textarea id="evComments" rows="3">' + esc(d.comments) + '</textarea></label>' +
      '<label class="f"><span>Lead who ran this evaluation *</span><select id="evLead"><option value="">— choose —</option>' + leads.map(l => '<option value="' + esc(l.email) + '"' + (l.email === d.lead ? ' selected' : '') + '>' + esc(l.name) + '</option>').join('') + '</select>' +
      '<div class="help">It goes to their Pending approval tab in the app.' + (leads.length ? '' : ' <b>No leads are set up yet — an admin adds them in the sheet’s Admins tab.</b>') + '</div></label>' +
      '<div class="submitbar"><div class="inner"><div class="grow progress"><b>' + done + ' of ' + f.skills.length + '</b> marked</div><button class="btn primary" id="evSubmit">Submit for approval</button></div></div>',
    { back: '#/evals', keepScroll: true });
    $$('.evseg button').forEach(b => b.onclick = () => { const i = +b.parentElement.dataset.i; d.results[i] = d.results[i] === b.dataset.v ? '' : b.dataset.v; saveDrafts(); keepScrollRender(draw); });
    $('#evDate').onchange = e => { d.date = e.target.value; saveDrafts(); };
    $('#evComments').oninput = e => { d.comments = e.target.value; saveDrafts(); };
    $('#evLead').onchange = e => { d.lead = e.target.value; saveDrafts(); };
    $('#evSubmit').onclick = () => {
      const miss = d.results.findIndex(x => !x);
      if (miss >= 0) { toast('Mark every skill Pass or Fail.', 'bad'); const el = $('#sk-' + miss); if (el) { el.scrollIntoView({ block: 'center' }); el.classList.add('flash'); } return; }
      if (!d.lead) { toast('Pick the lead who ran the evaluation.', 'bad'); $('#evLead').focus(); return; }
      if (!/^\d{4}-\d\d-\d\d$/.test(d.date)) { toast('Enter the evaluation date.', 'bad'); return; }
      const lead = leads.find(l => l.email === d.lead);
      enqueue({ kind: 'evaluation', evalId: existing && existing.status !== 'Approved' ? existing.id : uid('EV'), formId, date: d.date, results: d.results.slice(), comments: d.comments.trim(), leadEmail: d.lead, appUrl: appBase() });
      dropDraft(key);
      toast('Sent to ' + (lead ? lead.name : 'the lead') + ' for approval.');
      location.hash = '#/evals';
    };
  };
  window.scrollTo(0, 0);
  draw();
});

/* ---------- view / print one sheet ---------- */
function findEval(id) {
  const pools = [(S.boot && S.boot.myEvals) || [], (S.boot && S.boot.toApprove) || [], (S.evalYear && S.evalYear.evals) || []];
  for (const p of pools) { const e = p.find(x => x.id === id); if (e) return e; }
  return null;
}
route(/^evals\/view\/([^/]+)$/, (id) => {
  const e = findEval(id);
  if (!e) { setPage('Evaluation', '<div class="empty card">Not found on this phone. Sync and try again.</div>', { back: '#/evals' }); return; }
  const back = S.evalYear && S.evalYear.evals.some(x => x.id === id) && e.memberEmail !== me().email ? '#/evals/year/' + e.year : '#/evals';
  setPage(e.form, '<div class="btns noprint" style="margin-bottom:10px"><button class="btn" id="evPrint">Print / Save PDF</button></div><div class="card" style="padding:8px">' + evalSheetHtml(e, '') + '</div>', { back, noVersion: true });
  $('#evPrint').onclick = async () => printSheets([evalSheetHtml(e, await evalLogo())]);
});

/* ---------- lead: approve ---------- */
route(/^evals\/approve\/([^/]+)$/, async (id) => {
  let e = (S.boot.toApprove || []).find(x => x.id === id);
  if (!e && navigator.onLine !== false) { try { await refreshBoot(false); } catch (x) { /* offline */ } e = (S.boot.toApprove || []).find(x => x.id === id); }
  if (!e) {
    const mine = findEval(id);
    setPage('Approve evaluation', '<div class="empty card">' + (mine && mine.status !== 'Pending' ? 'This evaluation was already ' + mine.status.toLowerCase() + '.' : 'Nothing waiting for your approval here. It may have been approved already, or it’s assigned to another lead.') + '</div><a class="btn block" href="#/evals">Skills evaluations</a>', { back: '#/evals' });
    return;
  }
  const fails = e.results.filter(x => x === 'Fail').length;
  setPage('Approve evaluation', '<div class="card"><b>' + esc(e.member) + '</b> — ' + esc(e.form) + '<div class="small muted">Evaluated ' + ddmmyy(e.date) + ' · ' + (e.results.length - fails) + ' pass, ' + fails + ' fail</div></div>' +
    '<div class="card" style="padding:8px">' + evalSheetHtml(e, '') + '</div>' +
    '<label class="f"><span>Note (optional when approving, required when sending back)</span><textarea id="evNote" rows="2"></textarea></label>' +
    '<div class="btns"><button class="btn primary" id="evApprove">✓ Approve</button><button class="btn danger" id="evReturn">Send back</button></div>' +
    '<p class="small muted">Approving signs the sheet with your name and today’s date, and saves it as a PDF in the ' + esc(e.year) + ' evaluations folder.</p>', { back: '#/evals?tab=approve' });
  const decide = async decision => {
    if (!needOnline()) return;
    const note = $('#evNote').value.trim();
    if (decision === 'return' && !note) { toast('Add a note saying what needs to change.', 'bad'); $('#evNote').focus(); return; }
    $('#evApprove').disabled = $('#evReturn').disabled = true;
    try {
      const signed = Object.assign({}, e, { status: 'Approved', decidedBy: me().name, decidedAt: new Date().toISOString(), leadNote: note });
      const html = decision === 'approve' ? evalSheetHtml(signed, await evalLogo()) : '';
      await api('evalDecision', { id, decision, note, html }, { timeout: 120000 });
      toast(decision === 'approve' ? 'Approved — ' + e.member + ' will see it in the app.' : 'Sent back to ' + e.member + '.');
      await refreshBoot(false);
      location.hash = '#/evals?tab=approve';
    } catch (err) { toast(err.message, 'bad'); $('#evApprove').disabled = $('#evReturn').disabled = false; }
  };
  $('#evApprove').onclick = () => decide('approve');
  $('#evReturn').onclick = () => decide('return');
});

/* ---------- admin: by year ---------- */
route(/^evals\/year\/(\d{4})$/, async (year) => {
  if (!adminGuard()) return;
  setPage('Evaluations ' + year, '<div class="loading">Loading…</div>', { back: '#/evals', noVersion: true });
  let data;
  try { data = S.evalYear = await api('evalYear', { year }); } catch (e) { setPage('Evaluations', '<div class="err-msg">' + esc(e.message) + '</div>', { back: '#/evals' }); return; }
  const forms = data.forms, evs = data.evals;
  const best = (email, formId) => evs.filter(e => e.memberEmail === email && e.formId === formId)
    .sort((a, b) => (evalStatusOrder[b.status] || 0) - (evalStatusOrder[a.status] || 0) || String(b.submittedAt).localeCompare(String(a.submittedAt)))[0];
  const approvedOf = email => forms.map(f => best(email, f.id)).filter(e => e && e.status === 'Approved');
  const full = data.members.filter(m => forms.length && approvedOf(m.email).length === forms.length).length;
  const pending = evs.filter(e => e.status === 'Pending');
  setPage('Evaluations ' + year,
    '<div class="card noprint"><label class="f" style="margin:0"><span>Year</span><select id="evYearSel">' + data.years.map(y => '<option' + (y === year ? ' selected' : '') + '>' + y + '</option>').join('') + '</select></label>' +
    (data.folderUrl ? '<a class="btn block" style="margin-top:10px" href="' + esc(data.folderUrl) + '" target="_blank" rel="noopener">📁 Open ' + year + ' PDF folder in Google Drive</a>' : '<div class="help" style="margin-top:8px">The ' + year + ' Drive folder is created when the first evaluation of the year is approved.</div>') + '</div>' +
    '<div class="stats"><div class="stat"><b style="color:var(--good)">' + full + '</b><span>of ' + data.members.length + ' members finished all ' + forms.length + '</span></div><div class="stat"><b style="color:var(--bad)">' + (data.members.length - full) + '</b><span>still missing required evaluations</span></div><div class="stat"><b style="color:var(--warn)">' + pending.length + '</b><span>waiting for a lead</span></div></div>' +
    '<div class="cgwrap"><table class="cg"><thead><tr><th class="cg-name">Member</th>' + forms.map(f => '<th>' + esc(f.title) + '</th>').join('') + '</tr></thead><tbody>' +
    data.members.map(m => '<tr><th class="cg-name"><button class="linkbtn" style="color:inherit;text-align:left" data-mprint="' + esc(m.email) + '">' + esc(m.name) + '</button>' + (m.pending ? '<div class="tiny muted" style="font-weight:400">not signed up yet</div>' : '') + '</th>' + forms.map(f => {
      const e = best(m.email, f.id);
      if (!e) return '<td class="cg-no"><button disabled style="cursor:default">Not done</button></td>';
      if (e.status === 'Approved') return '<td class="cg-ok"><button data-ev="' + esc(e.id) + '">✓ ' + ddmmyy(e.decidedAt) + '<small>' + esc(e.decidedBy) + '</small></button></td>';
      if (e.status === 'Returned') return '<td class="cg-no"><button data-ev="' + esc(e.id) + '">Sent back<small>' + esc(e.decidedBy) + '</small></button></td>';
      return '<td class="cg-no"><button data-wait="' + esc(e.id) + '">Waiting<small>' + esc(e.lead) + '</small></button></td>';
    }).join('') + '</tr>').join('') + '</tbody></table></div>' +
    '<p class="small muted noprint">Tap ✓ to view or print a sheet, a member’s name to print all their approved sheets, or “Waiting” to change the lead.</p>' +
    '<div class="btns noprint"><button class="btn primary" id="evPrintAll"' + (evs.some(e => e.status === 'Approved') ? '' : ' disabled') + '>Print / Save PDF — all approved ' + year + '</button></div>',
  { back: '#/evals', noVersion: true });
  $('#evYearSel').onchange = e => { location.hash = '#/evals/year/' + e.target.value; };
  onClick('[data-ev]', (e, b) => { location.hash = '#/evals/view/' + encodeURIComponent(b.dataset.ev); });
  onClick('[data-mprint]', async (e, b) => {
    const list = approvedOf(b.dataset.mprint);
    if (!list.length) { toast('No approved evaluations for ' + year + ' yet.', 'bad'); return; }
    const logo = await evalLogo(); printSheets(list.map(x => evalSheetHtml(x, logo)));
  });
  $('#evPrintAll').onclick = async () => {
    const logo = await evalLogo();
    const list = []; data.members.forEach(m => approvedOf(m.email).forEach(x => list.push(x)));
    printSheets(list.map(x => evalSheetHtml(x, logo)));
  };
  onClick('[data-wait]', async (e, b) => {
    const ev = evs.find(x => x.id === b.dataset.wait);
    const r = await formModal({ title: ev.member + ' — ' + ev.form, submit: 'Change lead', intro: 'Waiting for <b>' + esc(ev.lead) + '</b> since ' + fmtDT(ev.submittedAt) + '. If they can’t approve it, pick another lead (it moves to their Pending approval tab).',
      values: { lead: ev.leadEmail }, fields: [{ name: 'lead', label: 'Lead', type: 'select', options: evaluators().filter(x => x.email !== ev.memberEmail).map(x => [x.email, x.name]) }],
      actions: [{ label: 'View sheet', value: 'view' }] });
    if (!r) return;
    if (r._action === 'view') { location.hash = '#/evals/view/' + encodeURIComponent(ev.id); return; }
    if (r.lead === ev.leadEmail || !needOnline()) return;
    try { await api('evalChangeLead', { id: ev.id, leadEmail: r.lead }); toast('Lead changed and emailed.'); render(); } catch (err) { toast(err.message, 'bad'); }
  });
});

/* ---------- admin: edit forms ---------- */
route(/^admin\/evalforms$/, () => {
  if (!adminGuard()) return;
  const forms = evalForms();
  setPage('Evaluation forms', '<p class="small muted" style="margin-top:0">These are the check sheets members fill in. Edits apply to new evaluations; sheets already submitted keep the wording they were done with.</p>' +
    '<div class="list">' + forms.map(f => '<button class="li" data-ef="' + esc(f.id) + '"><div class="grow"><div class="t">' + esc(f.title) + '</div><div class="s">' + plural(f.skills.length, 'skill') + (f.version ? ' · version ' + esc(f.version) : '') + '</div></div><span class="chev">›</span></button>').join('') + '</div>' +
    '<button class="btn block" id="efAdd">+ Add a form</button>', { back: '#/evals' });
  const edit = async f => {
    f = f || { title: '', heading: 'Standard Evaluation Rope Technician: ', standard: '', task: '', outcome: '', conditions: '', testName: '', skills: [], version: (forms[0] || {}).version || '' };
    const r = await formModal({ title: f.id ? f.title : 'New evaluation form', values: Object.assign({}, f, { skills: f.skills.join('\n') }),
      fields: [{ name: 'title', label: 'Name in the app', required: true }, { name: 'heading', label: 'Heading on the sheet' }, { name: 'standard', label: 'Standard' }, { name: 'task', label: 'Task', type: 'textarea', rows: 2 },
        { name: 'outcome', label: 'Performance outcome', type: 'textarea', rows: 2 }, { name: 'conditions', label: 'Conditions', type: 'textarea', rows: 2 }, { name: 'testName', label: 'Skills table title', placeholder: 'e.g. KNOTS' },
        { name: 'skills', label: 'Skills — one per line', type: 'textarea', rows: 8, required: true }, { name: 'version', label: 'Form version', placeholder: 'e.g. 25.1' }],
      actions: f.id ? [{ label: 'Remove form', value: 'remove', danger: true }] : [] });
    if (!r || !needOnline()) return;
    try {
      if (r._action === 'remove') {
        if (!(await confirmBox('Remove <b>' + esc(f.title) + '</b>? Members won’t see it any more; completed sheets are kept.', 'Remove', true))) return;
        S.boot.evalForms = (await api('evalFormRemove', { id: f.id })).forms;
      } else S.boot.evalForms = (await api('evalFormSave', { form: Object.assign({ id: f.id }, r) })).forms;
      saveBoot(); toast('Saved.'); render();
    } catch (err) { toast(err.message, 'bad'); }
  };
  onClick('[data-ef]', (e, b) => edit(forms.find(f => f.id === b.dataset.ef)));
  $('#efAdd').onclick = () => edit(null);
});
