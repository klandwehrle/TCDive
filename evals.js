/* Dive Team Inventory — skills evaluations (check sheets) */
'use strict';

const EVAL_ORG = ['Thurston County Dive Rescue', 'Rope Rescue Training'];
const evalForms = () => (S.boot && S.boot.evalForms) || [];
const evaluators = () => (S.boot && S.boot.evaluators) || [];
const thisYear = () => String(new Date().getFullYear());
const toAgree = () => (S.boot && S.boot.toAgree) || [];
const evalsGiven = () => (S.boot && S.boot.evalsGiven) || [];
const evalMembers = () => ((S.boot && S.boot.members) || []).filter(m => m.email !== me().email);
const evalStatusOrder = { Approved: 3, Pending: 2, Returned: 1 };


/* Flow: an evaluator (anyone in the Admins tab) picks a member and fills in the sheet → the member sees it on their home
   screen and agrees (saved, PDF to Drive) or disagrees with a note (back to the evaluator to fix and resend). */
const byStatus = (a, b) => (evalStatusOrder[b.status] || 0) - (evalStatusOrder[a.status] || 0) || String(b.submittedAt).localeCompare(String(a.submittedAt));

/** My record for a form in a year (agreed wins, then waiting, then disagreed). */
function myEval(formId, year) {
  return ((S.boot && S.boot.myEvals) || []).filter(e => e.formId === formId && e.year === year).sort(byStatus)[0] || null;
}
/** The newest sheet I gave this member for a form this year. */
function givenEval(memberEmail, formId, year) {
  const list = evalsGiven().filter(e => e.memberEmail === memberEmail && e.formId === formId && e.year === year);
  // A sheet still in progress (waiting / disagreed) comes first, so starting again reopens it instead of making a duplicate.
  const open = list.filter(e => e.status !== 'Approved').sort((a, b) => String(b.submittedAt).localeCompare(String(a.submittedAt)))[0];
  return open || list.sort(byStatus)[0] || null;
}

/** Shows a sent evaluation straight away, before it uploads. */
function applyEvalLocal(op) {
  if (!S.boot) return;
  const list = S.boot.evalsGiven = S.boot.evalsGiven || [];
  const form = evalForms().find(f => f.id === op.formId) || {};
  const m = evalMembers().find(x => x.email === op.memberEmail) || { name: op.memberEmail };
  const rec = { id: op.evalId, formId: op.formId, form: form.title, year: op.date.slice(0, 4), date: op.date, member: m.name, memberEmail: op.memberEmail,
    lead: me().name, leadEmail: me().email, results: op.results, comments: op.comments, status: 'Pending', submittedAt: op.queuedAt || new Date().toISOString(),
    leadNote: '', snapshot: Object.assign({}, form, { by: 'evaluator' }), pending: true };
  const i = list.findIndex(e => e.id === op.evalId);
  if (i >= 0) { if (list[i].status !== 'Approved') list[i] = Object.assign(list[i], rec); } else list.push(rec);
}

function evalChip(e, forEvaluator) {
  if (!e) return forEvaluator ? '<span class="chip">Not started</span>' : '<span class="chip warn">Required</span>';
  if (e.status === 'Approved') return '<span class="chip good">✓ ' + ddmmyy(e.decidedAt || e.date) + '</span>';
  if (e.status === 'Returned') return '<span class="chip bad">' + (forEvaluator ? 'Disagreed' : 'You disagreed') + '</span>';
  return '<span class="chip warn">' + (forEvaluator ? 'Waiting for member' : 'Agree needed') + '</span>';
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
  const byEvaluator = !!(e.snapshot && e.snapshot.by === 'evaluator');
  const leadSign = byEvaluator ? esc(e.lead) + '<div style="font-size:9.5px;color:#333">Evaluated in app</div>'
    : approved ? esc(e.decidedBy || e.lead) + '<div style="font-size:9.5px;color:#333">Approved in app</div>' : '<span style="color:#9a5b00">' + (e.status === 'Returned' ? 'Sent back' : 'Awaiting approval') + ' — ' + esc(e.lead) + '</span>';
  const leadDate = byEvaluator ? ddmmyy(e.submittedAt || e.date) : approved ? ddmmyy(e.decidedAt) : '';
  const memberSign = esc(e.member) + '<div style="font-size:9.5px;color:' + (byEvaluator && !approved ? '#9a5b00' : '#333') + '">' +
    (!byEvaluator ? 'Submitted in app' : approved ? 'Agreed in app' : e.status === 'Returned' ? 'Disagreed' : 'Waiting to agree') + '</div>';
  const memberDate = byEvaluator ? (approved ? ddmmyy(e.decidedAt) : '') : ddmmyy(e.submittedAt || e.date);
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
    (e.leadNote && approved ? '<div style="border-bottom:1px solid #000;font-size:12px;padding:3px 2px"><b>' + (byEvaluator ? 'Candidate' : 'Lead') + ':</b> ' + esc(e.leadNote) + '</div>' : '') +
    '<table style="width:100%;border-collapse:collapse;margin-top:22px;font-size:12.5px"><tr>' +
    '<td style="border-bottom:1px solid #000;width:34%;padding:2px 4px;vertical-align:bottom">' + leadSign + '</td><td style="width:2%"></td>' +
    '<td style="border-bottom:1px solid #000;width:13%;padding:2px 4px;vertical-align:bottom">' + leadDate + '</td><td style="width:2%"></td>' +
    '<td style="border-bottom:1px solid #000;width:32%;padding:2px 4px;vertical-align:bottom">' + memberSign + '</td><td style="width:2%"></td>' +
    '<td style="border-bottom:1px solid #000;width:13%;padding:2px 4px;vertical-align:bottom">' + memberDate + '</td></tr>' +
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


/* ---------- list ---------- */
const canEvalForm = f => canLead(f.category);
const isEvaluator = () => evalForms().some(canEvalForm);

route(/^evals$/, (q) => {
  const y = thisYear();
  const ev = isEvaluator();
  const tab = ev && q && q.tab === 'give' ? 'give' : 'mine';
  const agree = toAgree().slice().sort((a, b) => String(a.submittedAt).localeCompare(String(b.submittedAt)));
  const back = evalsGiven().filter(e => e.status === 'Returned');
  const done = evalForms().filter(f => (myEval(f.id, y) || {}).status === 'Approved').length;
  const tabs = ev ? '<div class="tabs noprint"><button data-tab="mine" class="' + (tab === 'mine' ? 'on' : '') + '">My evaluations' + (agree.length ? ' <span class="badge">' + agree.length + '</span>' : '') + '</button>' +
    '<button data-tab="give" class="' + (tab === 'give' ? 'on' : '') + '">Evaluate members' + (back.length ? ' <span class="badge">' + back.length + '</span>' : '') + '</button></div>' : '';

  const sumLine = e => { const f = (e.results || []).filter(x => x === 'Fail').length; return ((e.results || []).length - f) + ' pass, ' + f + ' fail'; };
  const mineHtml = (agree.length ? '<div class="section-title"><span>Waiting for you to agree</span><span class="chip warn">' + agree.length + '</span></div><div class="list">' +
      agree.map(e => '<a class="li" href="#/evals/agree/' + encodeURIComponent(e.id) + '"><div class="grow"><div class="t">' + esc(e.form) + '</div><div class="s">Evaluated by ' + esc(e.lead) + ' · ' + ddmmyy(e.date) + ' · ' + sumLine(e) + '</div></div><span class="chip warn">Review</span><span class="chev">›</span></a>').join('') + '</div>' : '') +
    '<div class="section-title"><span>Required evaluations — ' + y + '</span><span class="chip' + (done === evalForms().length && done ? ' good' : '') + '">' + done + ' of ' + evalForms().length + '</span></div>' +
    '<div class="list">' + evalForms().map(f => ({ f, e: myEval(f.id, y) }))
      .filter(x => !(x.e && x.e.status === 'Pending')) // waiting ones are listed once, at the top
      .sort((a, b) => ({ undefined: 0, Returned: 1, Approved: 2 }[a.e && a.e.status] - { undefined: 0, Returned: 1, Approved: 2 }[b.e && b.e.status]))
      .map(({ f, e }) => {
      if (!e) return '<div class="li"><div class="grow"><div class="t">' + esc(f.title) + '</div><div class="s">Not done yet — an evaluator starts this sheet with you</div></div>' + evalChip(null) + '</div>';
      const sub = e.status === 'Approved' ? 'Evaluated by ' + esc(e.lead) + ' · you agreed ' + ddmmyy(e.decidedAt) :
        e.status === 'Returned' ? 'You disagreed: ' + esc(e.leadNote) + ' · back with ' + esc(e.lead) : 'Evaluated by ' + esc(e.lead) + ' · tap to review and agree';
      const href = e.status === 'Pending' ? '#/evals/agree/' : '#/evals/view/';
      return '<a class="li" href="' + href + encodeURIComponent(e.id) + '"><div class="grow"><div class="t">' + esc(f.title) + '</div><div class="s">' + sub + '</div></div>' + evalChip(e) + '<span class="chev">›</span></a>';
    }).join('') + (evalForms().length ? '' : '<div class="empty">No evaluation forms yet.</div>') + '</div>' +
    (agree.length ? '<p class="small muted" style="margin:6px 2px 0">' + plural(agree.length, 'sheet') + ' waiting for you to agree ' + (agree.length === 1 ? 'is' : 'are') + ' listed at the top.</p>' : '') +
    '<p class="small muted">All ' + evalForms().length + ' evaluations are required every year. Your evaluator fills in the sheet with you; it then shows up here for you to agree to.</p>';

  const waiting = evalsGiven().filter(e => e.status === 'Pending').sort((a, b) => String(b.submittedAt).localeCompare(String(a.submittedAt)));
  const agreed = evalsGiven().filter(e => e.status === 'Approved' && e.year === y).sort((a, b) => String(b.decidedAt).localeCompare(String(a.decidedAt)));
  const row = (e, chip) => '<a class="li" href="#/evals/do/' + encodeURIComponent(e.formId) + '?member=' + encodeURIComponent(e.memberEmail) + '&id=' + encodeURIComponent(e.id) + '"><div class="grow"><div class="t">' + esc(e.member) + ' — ' + esc(e.form) + '</div><div class="s">' +
    (!evalMembers().some(m => m.email === e.memberEmail) ? '<b style="color:var(--bad)">⚠ Sent to ' + esc(e.memberEmail) + ', which isn’t on the member list — tap to fix</b>' :
      e.status === 'Returned' ? '<b>Disagreed:</b> ' + esc(e.leadNote) : e.status === 'Approved' ? 'Agreed ' + ddmmyy(e.decidedAt) : 'Sent ' + fmtDT(e.submittedAt) + (e.pending ? ' · uploads when you have signal' : '')) + '</div></div>' + chip + '<span class="chev">›</span></a>';
  const giveHtml = '<a class="btn primary block" href="#/evals/new">+ Start an evaluation</a>' +
    (back.length ? '<div class="section-title"><span>Disagreed — review and resend</span><span class="chip bad">' + back.length + '</span></div><div class="list">' + back.map(e => row(e, evalChip(e, true))).join('') + '</div>' : '') +
    '<div class="section-title"><span>Waiting for the member to agree</span><span class="chip">' + waiting.length + '</span></div>' +
    (waiting.length ? '<div class="list">' + waiting.map(e => row(e, evalChip(e, true))).join('') + '</div>' : '<div class="empty card">Nothing waiting.</div>') +
    (agreed.length ? '<div class="section-title"><span>Agreed in ' + y + '</span><span class="chip good">' + agreed.length + '</span></div><div class="list">' +
      agreed.map(e => '<a class="li" href="#/evals/view/' + encodeURIComponent(e.id) + '"><div class="grow"><div class="t">' + esc(e.member) + ' — ' + esc(e.form) + '</div><div class="s">Agreed ' + ddmmyy(e.decidedAt) + '</div></div>' + evalChip(e, true) + '<span class="chev">›</span></a>').join('') + '</div>' : '') +
    '<p class="small muted">Pick the member, mark each skill Pass or Fail and send it. The member agrees to it in the app; if they disagree, it comes back here with their note.</p>';

  setPage('Skills evaluations', tabs + (tab === 'give' ? giveHtml : mineHtml) +
    (isAdmin() ? '<div class="btns" style="margin-top:12px"><a class="btn" href="#/evals/year/' + y + '">All members by year</a><a class="btn" href="#/admin/evalforms">Edit forms</a></div>' : ''),
  { back: '#/', refreshable: true });
  onClick('[data-tab]', (e, b) => { location.replace('#/evals' + (b.dataset.tab === 'give' ? '?tab=give' : '')); });
});

/* ---------- evaluator: pick member, then sheet ---------- */
route(/^evals\/new$/, (q) => {
  if (!isEvaluator()) { location.replace('#/evals'); return; }
  const y = thisYear();
  const member = q && q.member ? evalMembers().find(m => m.email === q.member) : null;
  if (!member) {
    const draw = (filter) => {
      const f = (filter || '').toLowerCase();
      const list = evalMembers().filter(m => !f || m.name.toLowerCase().includes(f) || m.email.includes(f));
      $('#evMemList').innerHTML = list.map(m => '<a class="li" href="#/evals/new?member=' + encodeURIComponent(m.email) + '"><div class="grow"><div class="t">' + esc(m.name) + '</div><div class="s">' + esc(m.email) + '</div></div><span class="chev">›</span></a>').join('') ||
        '<div class="empty">No member matches “' + esc(filter) + '”.</div>';
    };
    setPage('Who are you evaluating?', '<input type="search" id="evMemSearch" placeholder="Type a name" autocomplete="off" style="margin-bottom:10px"><div class="list" id="evMemList"></div>' +
      (evalMembers().length ? '' : '<p class="small muted">The member list downloads when the app is opened with signal.</p>'), { back: '#/evals?tab=give' });
    draw('');
    $('#evMemSearch').oninput = e => draw(e.target.value);
    return;
  }
  setPage(member.name, '<p class="small muted" style="margin-top:0">Pick the evaluation for <b>' + esc(member.name) + '</b> (' + y + ').</p><div class="list">' + evalForms().filter(canEvalForm).map(f => {
    const e = givenEval(member.email, f.id, y);
    return '<a class="li" href="#/evals/do/' + encodeURIComponent(f.id) + '?member=' + encodeURIComponent(member.email) + '"><div class="grow"><div class="t">' + esc(f.title) + '</div><div class="s">' + plural(f.skills.length, 'skill') +
      (e && e.status === 'Approved' ? ' · agreed ' + ddmmyy(e.decidedAt) + ' (tap to evaluate again)' : '') + '</div></div>' + evalChip(e, true) + '<span class="chev">›</span></a>';
  }).join('') + '</div><a class="btn block" href="#/evals/new">Pick a different member</a>', { back: '#/evals?tab=give' });
});

route(/^evals\/do\/([^/]+)$/, (formId, q) => {
  const f = evalForms().find(x => x.id === formId);
  const member = q && q.member ? evalMembers().find(m => m.email === q.member) : null;
  const stuck = q && q.id ? evalsGiven().find(e => e.id === q.id) : null;
  if (stuck && (!f || !member || !canEvalForm(f))) { stuckEval(stuck, !member ? 'member' : !f ? 'form' : 'perm'); return; }
  if (!f || !canEvalForm(f) || !member) { location.replace(isEvaluator() ? '#/evals/new' : '#/evals'); return; }
  const y = thisYear();
  // A specific sheet (from the Evaluate members list) wins; otherwise the newest one this year.
  const picked = q && q.id ? evalsGiven().find(e => e.id === q.id && e.formId === formId) : null;
  const prev = picked || givenEval(member.email, formId, y);
  const existing = prev && prev.status !== 'Approved' ? prev : null;
  if (existing && existing.status === 'Pending' && !(q && q.edit)) {
    setPage(f.title, '<div class="lastfound"><b class="h">Waiting for ' + esc(member.name) + ' to agree</b>Sent ' + fmtDT(existing.submittedAt) + '. ' +
      (existing.pending ? 'It uploads when this phone has signal.' : 'It’s on their home screen in the app.') + '</div>' +
      '<div class="card" style="padding:8px">' + evalSheetHtml(existing, '') + '</div>' +
      '<div class="btns"><a class="btn" href="#/evals/do/' + encodeURIComponent(formId) + '?member=' + encodeURIComponent(member.email) + '&id=' + encodeURIComponent(existing.id) + '&edit=1">Change and resend</a><button class="btn" id="evMove">Send to a different member</button><button class="btn danger" id="evDel">Delete</button></div>' +
      '<p class="small muted">' + esc(member.name.split(' ')[0]) + ' doesn’t see it? They may have signed up with a different email — use <b>Send to a different member</b> to pick their account.</p>', { back: '#/evals/new?member=' + encodeURIComponent(member.email) });
    $('#evDel').onclick = () => deleteEval(existing, '#/evals?tab=give');
    $('#evMove').onclick = () => reassignEval(existing);
    return;
  }
  const key = 'eval:' + formId + ':' + member.email;
  const d = S.drafts[key] || (S.drafts[key] = existing ? { results: existing.results.slice(), comments: existing.comments || '', date: existing.date }
    : { results: f.skills.map(() => ''), comments: '', date: todayISO() });
  if (d.results.length !== f.skills.length) d.results = f.skills.map((s, i) => d.results[i] || '');
  const draw = () => {
    const done = d.results.filter(Boolean).length;
    setPage(f.title, '<div class="card"><div class="small muted">Evaluating</div><b>' + esc(member.name) + '</b><div class="small muted">Evaluator: ' + esc(me().name) + '</div></div>' +
      (existing && existing.status === 'Returned' ? '<div class="err-msg"><b>' + esc(member.name) + ' disagreed:</b> ' + esc(existing.leadNote) + '</div>' : '') +
      (prev && prev.status === 'Approved' ? '<div class="lastfound"><b class="h">Already agreed ' + ddmmyy(prev.decidedAt) + '</b>Sending this starts a new evaluation for ' + y + '.</div>' : '') +
      '<div class="card small"><div style="font-weight:700;margin-bottom:6px">' + esc(f.heading) + '</div>' +
      '<div><b>Standard:</b> ' + esc(f.standard) + '</div><div><b>Task:</b> ' + esc(f.task) + '</div><div><b>Performance outcome:</b> ' + esc(f.outcome) + '</div><div><b>Conditions:</b> ' + esc(f.conditions) + '</div></div>' +
      '<div class="section-title"><span>' + esc(f.testName || 'Skills') + '</span><span>' + done + ' of ' + f.skills.length + '</span></div>' +
      '<div class="ck">' + f.skills.map((s, i) => '<div class="evrow' + (d.results[i] ? ' r-' + d.results[i] : '') + '" id="sk-' + i + '"><div class="grow"><b>' + (i + 1) + '.</b> ' + esc(s) + '</div>' +
        '<div class="seg evseg" data-i="' + i + '"><button type="button" data-v="Pass" class="good' + (d.results[i] === 'Pass' ? ' on' : '') + '">Pass</button><button type="button" data-v="Fail" class="bad' + (d.results[i] === 'Fail' ? ' on' : '') + '">Fail</button></div></div>').join('') + '</div>' +
      '<label class="f"><span>Evaluation date</span><input type="date" id="evDate" value="' + esc(d.date) + '" max="' + todayISO() + '"></label>' +
      '<label class="f"><span>Evaluator / candidate comments</span><textarea id="evComments" rows="3">' + esc(d.comments) + '</textarea></label>' +
      (existing ? '<button class="btn danger block" id="evDel">Delete this evaluation</button>' : (done || d.comments ? '<button class="btn block" id="evDiscard">Discard — don’t send</button>' : '')) +
      '<div class="submitbar"><div class="inner"><div class="grow progress"><b>' + done + ' of ' + f.skills.length + '</b> marked</div><button class="btn primary" id="evSubmit">Send to ' + esc(member.name.split(' ')[0]) + ' to agree</button></div></div>',
    { back: '#/evals/new?member=' + encodeURIComponent(member.email), keepScroll: true });
    $$('.evseg button').forEach(b => b.onclick = () => { const i = +b.parentElement.dataset.i; d.results[i] = d.results[i] === b.dataset.v ? '' : b.dataset.v; saveDrafts(); keepScrollRender(draw); });
    $('#evDate').onchange = e => { d.date = e.target.value; saveDrafts(); };
    if ($('#evDel')) $('#evDel').onclick = () => deleteEval(existing, '#/evals?tab=give', key);
    if ($('#evDiscard')) $('#evDiscard').onclick = async () => {
      if (!(await confirmBox('Discard this ' + esc(f.title) + ' sheet for ' + esc(member.name) + '? Nothing was sent.', 'Discard', true))) return;
      dropDraft(key); toast('Discarded.'); location.hash = '#/evals?tab=give';
    };
    $('#evComments').oninput = e => { d.comments = e.target.value; saveDrafts(); };
    $('#evSubmit').onclick = () => {
      const miss = d.results.findIndex(x => !x);
      if (miss >= 0) { toast('Mark every skill Pass or Fail.', 'bad'); const el = $('#sk-' + miss); if (el) { el.scrollIntoView({ block: 'center' }); el.classList.add('flash'); } return; }
      if (!/^\d{4}-\d\d-\d\d$/.test(d.date)) { toast('Enter the evaluation date.', 'bad'); return; }
      enqueue({ kind: 'evaluation', evalId: existing ? existing.id : uid('EV'), formId, memberEmail: member.email, date: d.date, results: d.results.slice(), comments: d.comments.trim(), appUrl: appBase() });
      dropDraft(key);
      toast('Sent to ' + member.name + ' to agree.');
      location.hash = '#/evals/new?member=' + encodeURIComponent(member.email); // back to this member's sheets for the next one
    };
  };
  window.scrollTo(0, 0);
  draw();
});

/** A sheet the evaluator can't open normally: its email isn't on the member list, or its form was removed. */
function stuckEval(e, why) {
  const canFix = e.status !== 'Approved' && (e.leadEmail === me().email || isAdmin());
  setPage(e.form || 'Evaluation', '<div class="err-msg">' + (why === 'member'
      ? '<b>This sheet was sent to ' + esc(e.memberEmail) + '</b>, which isn’t on the member list, so ' + esc(e.member || 'the member') + ' can’t see it. Usually they signed up with a different email, or their email was changed. Send it to the right member, or delete it.'
      : why === 'perm' ? '<b>You’re not listed as a ' + esc((evalForms().find(x => x.id === e.formId) || {}).category || '') + ' evaluator</b> (Admin → Evaluators), so you can’t change this sheet. You can still view it, send it to the right member, or delete it.'
      : '<b>This evaluation form was removed</b> from the list. The sheet below is kept as it was sent.' + (canFix ? ' Delete it if it’s no longer needed.' : '')) + '</div>' +
    '<div class="card" style="padding:8px">' + evalSheetHtml(e, '') + '</div>' +
    (canFix ? '<div class="btns">' + (why !== 'form' ? '<button class="btn primary" id="evMove">Send to a different member</button>' : '') + '<button class="btn danger" id="evDel">Delete</button></div>' : ''),
  { back: '#/evals?tab=give', noVersion: true });
  if ($('#evMove')) $('#evMove').onclick = () => reassignEval(e);
  if ($('#evDel')) $('#evDel').onclick = () => deleteEval(e, '#/evals?tab=give');
}
async function reassignEval(e, back) {
  if (!needOnline()) return;
  const ms = evalMembers().filter(m => m.email !== e.leadEmail).sort((a, b) => a.name.localeCompare(b.name));
  const guess = ms.find(m => m.email !== e.memberEmail && e.member && m.name.toLowerCase() === String(e.member).toLowerCase()); // e.g. their other account
  const v = await formModal({ title: 'Send to a different member', submit: 'Send', intro: esc(e.form) + ' — currently addressed to ' + esc(e.memberEmail) + '.',
    values: { email: guess ? guess.email : '' }, fields: [{ name: 'email', label: 'Member', type: 'select', required: true, options: [['', '— choose —']].concat(ms.map(m => [m.email, m.name + ' (' + m.email + ')'])) }] });
  if (!v || !v.email) return;
  try { await api('evalReassign', { id: e.id, memberEmail: v.email }); } catch (err) { toast(err.message, 'bad'); return; }
  try { await refreshBoot(false); } catch (x) { /* */ }
  const m = ms.find(x => x.email === v.email);
  toast('Sent to ' + (m ? m.name : v.email) + ' to agree.');
  location.hash = back || '#/evals/new?member=' + encodeURIComponent(v.email);
}

/** Delete a sheet sent by mistake (only before the member agrees). A sheet still waiting to upload is just cancelled. */
async function deleteEval(e, back, draftKey) {
  if (!e) return;
  if (!(await confirmBox('Delete the <b>' + esc(e.form) + '</b> evaluation for <b>' + esc(e.member) + '</b>' + (e.date ? ' (' + ddmmyy(e.date) + ')' : '') + '?<br><br>' +
    'It disappears from their list' + (e.status === 'Returned' ? '' : ' and they won’t be asked to agree') + '. Use this for a sheet sent by mistake or a duplicate.', 'Delete', true))) return;
  const q = S.queue.findIndex(op => op.kind === 'evaluation' && op.evalId === e.id);
  const dropLocal = () => { if (S.boot && S.boot.evalsGiven) S.boot.evalsGiven = S.boot.evalsGiven.filter(x => x.id !== e.id); if (S.evalYear) S.evalYear.evals = S.evalYear.evals.filter(x => x.id !== e.id); saveBoot(); if (draftKey) dropDraft(draftKey); };
  if (q >= 0 && e.pending) { S.queue.splice(q, 1); store.set('queue', S.queue); dropLocal(); toast('Deleted (it hadn’t uploaded yet).'); location.hash = back; return; }
  if (!needOnline()) return;
  try { await api('evalDelete', { id: e.id }); } catch (err) { toast(err.message, 'bad'); return; }
  dropLocal();
  try { await refreshBoot(false); } catch (x) { /* offline */ }
  toast('Evaluation deleted.'); location.hash = back;
}

/* ---------- view / print one sheet ---------- */
function findEval(id) {
  const pools = [(S.boot && S.boot.myEvals) || [], toAgree(), evalsGiven(), (S.evalYear && S.evalYear.evals) || [], (S.evalYear && S.evalYear.orphans) || []];
  for (const p of pools) { const e = p.find(x => x.id === id); if (e) return e; }
  return null;
}
route(/^evals\/view\/([^/]+)$/, (id) => {
  const e = findEval(id);
  if (!e) { setPage('Evaluation', '<div class="empty card">Not found on this phone. Sync and try again.</div>', { back: '#/evals' }); return; }
  const back = S.evalYear && (S.evalYear.evals.concat(S.evalYear.orphans || [])).some(x => x.id === id) && e.memberEmail !== me().email && e.leadEmail !== me().email ? '#/evals/year/' + e.year
    : e.memberEmail === me().email ? '#/evals' : '#/evals?tab=give';
  const canDel = e.status !== 'Approved' && (e.leadEmail === me().email || isAdmin());
  setPage(e.form, '<div class="btns noprint" style="margin-bottom:10px"><button class="btn" id="evPrint">Print / Save PDF</button>' + (canDel && isEvaluator() ? '<button class="btn" id="evMove">Send to a different member</button>' : '') + (canDel ? '<button class="btn danger" id="evDel">Delete</button>' : '') + '</div><div class="card" style="padding:8px">' + evalSheetHtml(e, '') + '</div>', { back, noVersion: true });
  $('#evPrint').onclick = async () => printSheets([evalSheetHtml(e, await evalLogo())]);
  if ($('#evDel')) $('#evDel').onclick = () => deleteEval(e, back);
  if ($('#evMove')) $('#evMove').onclick = () => reassignEval(e, back);
});

/* ---------- member: agree ---------- */
route(/^evals\/agree\/([^/]+)$/, async (id) => {
  let e = toAgree().find(x => x.id === id);
  if (!e && navigator.onLine !== false) { try { await refreshBoot(false); } catch (x) { /* offline */ } e = toAgree().find(x => x.id === id); }
  if (!e) {
    const mine = findEval(id);
    setPage('Evaluation', '<div class="empty card">' + (mine && mine.status === 'Approved' ? 'You already agreed to this evaluation.' : mine && mine.status === 'Returned' ? 'You disagreed with this one; it’s back with ' + esc(mine.lead) + '.' : 'Nothing waiting for you here.') + '</div><a class="btn block" href="#/evals">Skills evaluations</a>', { back: '#/evals' });
    return;
  }
  const fails = e.results.filter(x => x === 'Fail').length;
  setPage('Review your evaluation', '<div class="card"><b>' + esc(e.form) + '</b><div class="small muted">Evaluated by ' + esc(e.lead) + ' · ' + ddmmyy(e.date) + ' · ' + (e.results.length - fails) + ' pass, ' + fails + ' fail</div></div>' +
    '<div class="card" style="padding:8px">' + evalSheetHtml(e, '') + '</div>' +
    '<label class="f"><span>Your note (optional when agreeing, required if you disagree)</span><textarea id="evNote" rows="2"></textarea></label>' +
    '<div class="btns"><button class="btn primary" id="evAgree">✓ I agree</button><button class="btn danger" id="evDisagree">I disagree</button></div>' +
    '<p class="small muted">Agreeing signs the sheet with your name and today’s date and saves it to the team’s ' + esc(e.year) + ' records. Disagreeing sends it back to ' + esc(e.lead) + ' with your note.</p>', { back: '#/evals' });
  const decide = async decision => {
    if (!needOnline()) return;
    const note = $('#evNote').value.trim();
    if (decision === 'disagree' && !note) { toast('Add a note saying what you disagree with.', 'bad'); $('#evNote').focus(); return; }
    $('#evAgree').disabled = $('#evDisagree').disabled = true;
    try {
      const signed = Object.assign({}, e, { status: 'Approved', decidedBy: me().name, decidedAt: new Date().toISOString(), leadNote: note });
      const html = decision === 'agree' ? evalSheetHtml(signed, await evalLogo()) : '';
      await api('evalDecision', { id, decision, note, html }, { timeout: 120000 });
      toast(decision === 'agree' ? 'Agreed and saved.' : 'Sent back to ' + e.lead + '.');
      await refreshBoot(false);
      location.hash = '#/evals';
    } catch (err) { toast(err.message, 'bad'); $('#evAgree').disabled = $('#evDisagree').disabled = false; }
  };
  $('#evAgree').onclick = () => decide('agree');
  $('#evDisagree').onclick = () => decide('disagree');
});
route(/^evals\/approve\/([^/]+)$/, (id) => { location.replace('#/evals/agree/' + id); });

/* ---------- admin: by year ---------- */
route(/^evals\/year\/(\d{4})$/, async (year) => {
  if (!adminGuard()) return;
  setPage('Evaluations ' + year, '<div class="loading">Loading…</div>', { back: '#/evals', noVersion: true });
  let data;
  try { data = S.evalYear = await api('evalYear', { year }); } catch (e) { setPage('Evaluations', '<div class="err-msg">' + esc(e.message) + '</div>', { back: '#/evals' }); return; }
  const forms = data.forms, evs = data.evals;
  const best = (email, formId) => evs.filter(e => e.memberEmail === email && e.formId === formId).sort(byStatus)[0];
  const approvedOf = email => forms.map(f => best(email, f.id)).filter(e => e && e.status === 'Approved');
  const full = data.members.filter(m => forms.length && approvedOf(m.email).length === forms.length).length;
  const pending = evs.filter(e => e.status === 'Pending');
  setPage('Evaluations ' + year,
    '<div class="card noprint"><label class="f" style="margin:0"><span>Year</span><select id="evYearSel">' + data.years.map(y => '<option' + (y === year ? ' selected' : '') + '>' + y + '</option>').join('') + '</select></label>' +
    (data.folderUrl ? '<a class="btn block" style="margin-top:10px" href="' + esc(data.folderUrl) + '" target="_blank" rel="noopener">📁 Open ' + year + ' PDF folder in Google Drive</a>' : '<div class="help" style="margin-top:8px">The ' + year + ' Drive folder is created when the first member agrees to an evaluation that year.</div>') + '</div>' +
    '<div class="stats"><div class="stat"><b style="color:var(--good)">' + full + '</b><span>of ' + data.members.length + ' members finished all ' + forms.length + '</span></div><div class="stat"><b style="color:var(--bad)">' + (data.members.length - full) + '</b><span>still missing required evaluations</span></div><div class="stat"><b style="color:var(--warn)">' + pending.length + '</b><span>waiting for the member to agree</span></div></div>' +
    '<div class="cgwrap"><table class="cg"><thead><tr><th class="cg-name">Member</th>' + forms.map(f => '<th>' + esc(f.title).replace(/\//g, '/<wbr>') + '</th>').join('') + '</tr></thead><tbody>' +
    data.members.map(m => '<tr><th class="cg-name"><button class="linkbtn" style="color:inherit;text-align:left" data-mprint="' + esc(m.email) + '">' + esc(m.name) + '</button>' + (m.pending ? '<div class="tiny muted" style="font-weight:400">not signed up yet</div>' : '') + '</th>' + forms.map(f => {
      const e = best(m.email, f.id);
      if (!e) return '<td class="cg-no"><button disabled style="cursor:default">Not done</button></td>';
      if (e.status === 'Approved') return '<td class="cg-ok"><button data-ev="' + esc(e.id) + '">✓ ' + ddmmyy(e.decidedAt) + '<small>' + esc(e.lead) + '</small></button></td>';
      if (e.status === 'Returned') return '<td class="cg-no"><button data-ev="' + esc(e.id) + '">Disagreed<small>' + esc(e.lead) + '</small></button></td>';
      return '<td class="cg-no"><button data-ev="' + esc(e.id) + '">Waiting to agree<small>' + esc(e.lead) + '</small></button></td>';
    }).join('') + '</tr>').join('') + '</tbody></table></div>' +
    '<p class="small muted noprint">Tap a cell to view or print that sheet (the small name is the evaluator), or a member’s name to print all their agreed sheets.</p>' +
    ((data.orphans || []).length ? '<div class="section-title"><span>⚠ Sheets nobody can see</span><span class="chip bad">' + data.orphans.length + '</span></div>' +
      '<p class="small muted" style="margin-top:0">Sent to an email that isn’t an active member (wrong or old email, or removed member). Open one to send it to the right member or delete it.</p><div class="list">' +
      data.orphans.map(o => '<a class="li" href="#/evals/view/' + encodeURIComponent(o.id) + '"><div class="grow"><div class="t">' + esc(o.member || o.memberEmail) + ' — ' + esc(o.form) + '</div><div class="s">' + esc(o.memberEmail) + ' · by ' + esc(o.lead) + ' · ' + ddmmyy(o.date) + '</div></div><span class="chev">›</span></a>').join('') + '</div>' : '') +
    '<div class="btns noprint"><button class="btn primary" id="evPrintAll"' + (evs.some(e => e.status === 'Approved') ? '' : ' disabled') + '>Print / Save PDF — all agreed ' + year + '</button></div>',
  { back: '#/evals', noVersion: true });
  $('#evYearSel').onchange = e => { location.hash = '#/evals/year/' + e.target.value; };
  const wrap = $('.cgwrap'); if (wrap && wrap.scrollWidth > wrap.clientWidth + 2) wrap.insertAdjacentHTML('afterend', '<div class="cg-hint noprint">Swipe sideways to see all ' + forms.length + ' evaluations →</div>');
  onClick('[data-ev]', (e, b) => { location.hash = '#/evals/view/' + encodeURIComponent(b.dataset.ev); });
  onClick('[data-mprint]', async (e, b) => {
    const list = approvedOf(b.dataset.mprint);
    if (!list.length) { toast('No agreed evaluations for ' + year + ' yet.', 'bad'); return; }
    const logo = await evalLogo(); printSheets(list.map(x => evalSheetHtml(x, logo)));
  });
  $('#evPrintAll').onclick = async () => {
    const logo = await evalLogo();
    const list = []; data.members.forEach(m => approvedOf(m.email).forEach(x => list.push(x)));
    printSheets(list.map(x => evalSheetHtml(x, logo)));
  };
});

/* ---------- admin: edit forms ---------- */
route(/^admin\/evalforms$/, () => {
  if (!adminGuard()) return;
  const forms = evalForms();
  setPage('Evaluation forms', '<p class="small muted" style="margin-top:0">These are the check sheets evaluators fill in. Edits apply to new evaluations; sheets already submitted keep the wording they were done with.</p>' +
    '<div class="list">' + forms.map(f => '<button class="li" data-ef="' + esc(f.id) + '"><div class="grow"><div class="t">' + esc(f.title) + '</div><div class="s">' + plural(f.skills.length, 'skill') + (f.version ? ' · version ' + esc(f.version) : '') + (f.category ? ' · ' + esc(f.category) : '') + '</div></div><span class="chev">›</span></button>').join('') + '</div>' +
    '<button class="btn block" id="efAdd">+ Add a form</button>', { back: '#/evals' });
  const edit = async f => {
    f = f || { category: (leadCats().find(c => c.kind === 'Evaluations') || {}).name || '', title: '', heading: 'Standard Evaluation Rope Technician: ', standard: '', task: '', outcome: '', conditions: '', testName: '', skills: [], version: (forms[0] || {}).version || '' };
    const r = await formModal({ title: f.id ? f.title : 'New evaluation form', values: Object.assign({}, f, { skills: f.skills.join('\n') }),
      fields: [{ name: 'title', label: 'Name in the app', required: true }, { name: 'heading', label: 'Heading on the sheet' }, { name: 'standard', label: 'Standard' }, { name: 'task', label: 'Task', type: 'textarea', rows: 2 },
        { name: 'outcome', label: 'Performance outcome', type: 'textarea', rows: 2 }, { name: 'conditions', label: 'Conditions', type: 'textarea', rows: 2 }, { name: 'testName', label: 'Skills table title', placeholder: 'e.g. KNOTS' },
        { name: 'skills', label: 'Skills — one per line', type: 'textarea', rows: 8, required: true }, { name: 'version', label: 'Form version', placeholder: 'e.g. 25.1' },
        { name: 'category', label: 'Who can give it (evaluator category)', type: 'select', options: leadCats().filter(c => c.kind === 'Evaluations').map(c => c.name), help: 'Manage evaluators in Admin → Evaluators.' }],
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
