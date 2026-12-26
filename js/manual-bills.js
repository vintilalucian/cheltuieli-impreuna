import { store } from './store.js';
import { matchOccurrences, knownAmount } from './recurrence-match.js';

// "De plătit manual": read-only agenda built from the private Facturi tab (store.state.bills).
// It is a reminder view only. It never posts to the ledger, never marks anything paid and has no payment state.
// Row convention (private Sheet data, nothing hardcoded here):
//   category "automat" -> bank debits automatically (AUTO); "manual" -> user pays (MANUAL); anything else -> METODĂ NECONFIRMATĂ (never assumed AUTO).
//   amount <= 1 (0 = unknown) is a placeholder; other amounts are shown as 'reper' (reference, not a verified debt), shown as "sumă de confirmat".
//   note: multiline text; every https://tasks.google.com/... link in it becomes a "Deschide în Tasks" button.
const esc = v => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const say = (msg, ms = 6000) => { try { const c = document.querySelector('#toast-container'); if (c) { const t = document.createElement('div'); t.className = 'toast'; t.textContent = msg; c.appendChild(t); setTimeout(() => { t.style.opacity = '0'; t.style.transition = 'opacity .25s'; setTimeout(() => t.remove(), 260); }, ms); return; } } catch (_) {} try { alert(msg); } catch (_) {} }; const TZ = 'Europe/Brussels';
const today = () => new Intl.DateTimeFormat('sv-SE', { timeZone: TZ }).format(new Date());
const dayNum = s => Math.round(Date.parse(s + 'T12:00:00Z') / 86400000);
const fmtDate = s => new Intl.DateTimeFormat('ro-RO', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(s + 'T12:00:00Z'));
const money = (n, c) => { try { return new Intl.NumberFormat('ro-RO', { style: 'currency', currency: c || 'EUR' }).format(Number(n) || 0); } catch { return `${n} ${c || ''}`; } };
const FREQ = { 'o-data': 'o dată', saptamanal: 'săptămânal', lunar: 'lunar', '2-luni': 'la 2 luni', trimestrial: 'trimestrial', semestrial: 'semestrial', anual: 'anual' };
const TASKS_RE = /https:\/\/tasks\.google\.com\/[^\s)]+/g;

function rel(due, t) {
  const d = dayNum(due) - dayNum(t);
  if (d < 0) return { text: `dată trecută (${-d} ${-d === 1 ? 'zi' : 'zile'}), verifică în Tasks`, cls: 'past' };
  if (d === 0) return { text: 'azi', cls: 'soon' };
  if (d === 1) return { text: 'mâine', cls: 'soon' };
  return { text: `în ${d} zile`, cls: d <= 7 ? 'soon' : '' };
}

// Machine metadata: last line of note is `agenda-v1:{json}` (never shown to the user), e.g. agenda-v1:{"bankMethod":"auto|manual|unknown","amountKind":"reference|unknown","taskUrls":[...],"ruleId":"<recurrence rule id>","agenda":false}
// bankMethod = how it is really paid (bank debits = auto, user pays = manual). Missing or unknown stays unknown, never guessed.
// ruleId links the row to a recurrence-rule card; agenda:false keeps a metadata-only row out of the agenda list.
function meta(b) {
  const lines = String(b.note || '').split('\n'); let m = {};
  for (let i = lines.length - 1; i >= 0; i--) { const l = lines[i].trim(); if (!l) continue; const j = l.replace(/^agenda-v1:\s*/, ''); if (j[0] === '{') { try { m = JSON.parse(j); lines.splice(i, 1); } catch { /* not metadata */ } } break; }
  return { m: m && typeof m === 'object' ? m : {}, note: lines.join('\n') };
}
const norm = v => { v = String(v || '').toLowerCase(); return v === 'auto' || v === 'automat' ? 'auto' : v === 'manual' ? 'manual' : 'unknown'; };
const kind = b => { const { m } = meta(b); return m.bankMethod ? norm(m.bankMethod) : norm(b.category); };
export function ruleMethodKind(ruleId, ruleType) {
  const bills = store.state.bills || [];
  let k = '';
  for (const x of bills) { const mp = meta(x).m.ruleBankMethods; if (mp && Object.prototype.hasOwnProperty.call(mp, ruleId)) { k = String(mp[ruleId]).toLowerCase(); break; } }
  if (!k) { const b = bills.find(x => x && meta(x).m.ruleId === ruleId); if (b) k = kind(b); }
  if (k === 'income' || (!k && ruleType === 'venit')) return 'income';
  return norm(k);
}
export function ruleMethodLabel(ruleId, ruleType) {
  const k = ruleMethodKind(ruleId, ruleType);
  if (k === 'income') return '<span class="mb-kind mb-income" title="venit, nu plată">VENIT</span>';
  return `<span class="mb-kind mb-${k}" title="${esc(KIND[k][1])}">${KIND[k][0]}</span>`;
}
export function methodChip(kindValue) {
  const k = KIND[kindValue] ? kindValue : 'unknown';
  return `<span class="mb-kind mb-${k}" title="${esc(KIND[k][1])}">${KIND[k][0]}</span>`;
}
// Categoria rândului, așa cum e în foaie. Unde categoria lipsește (sau nu există în Categorii), se arată tipul.
const TYPE_LABEL = { cheltuiala: 'Cheltuială', venit: 'Venit', transfer: 'Transfer', investitie: 'Investiție', ajustare: 'Ajustare sold', imprumut: 'Împrumut' };
export function catChip(catId, type) {
  const c = (store.state.categories || []).find(x => x && (x.id === catId || x.name === catId));
  if (c) return `<span class="cat-chip"><i style="background:${esc(c.color || '#8a8984')}"></i>${c.emoji ? `<span class="e">${esc(c.emoji)}</span>` : ''}${esc(c.name)}</span>`;
  return `<span class="cat-chip is-type" title="Categoria lipsește pe rând: se arată tipul">${esc(TYPE_LABEL[type] || type || 'Fără categorie')}</span>`;
}
// Toate facturile-recurență, ca date simple, pentru lista unică din Recurențe.
export function billListRows() {
  const states = billStates(store.state);
  return billList(store.state).map(b => {
    const st = states.get(b.id) || { status: 'open' };
    const occ = st.occurrence || billOccurrence(b);
    const mm = meta(b);
    return {
      key: 'bill:' + b.id,
      billId: b.id,
      ruleId: String(mm.m.ruleId || ''),
      name: b.name || '',
      date: occ.date || b.due || '',
      amount: occ.amount,
      currency: occ.currency || b.currency || '',
      type: occ.type || 'cheltuiala',
      category: occ.category || '',
      account: occ.account || '',
      toAccount: occ.toAccount || '',
      every: FREQ[b.frequency] || b.frequency || '',
      frequency: b.frequency || '',
      method: kind(b),
      status: st.status || 'open'
    };
  });
}
var KIND = { auto: ['AUTO', 'banca debitează automat, doar verifici'], manual: ['MANUAL', 'tu plătești'], unknown: ['METODĂ NECONFIRMATĂ', 'nu se știe încă cum se plătește'] };

function hasCategory(id) { return Boolean(id) && (store.state.categories || []).some(c => c && (c.id === id || c.name === id)); }

function investmentDestination(accId) {
  const a = (store.state.accounts || []).find(x => x && x.id === accId);
  return Boolean(a && a.type === 'investitii');
}

// Contul scadenței: id-ul salvat în entryDefaults sau numele contului din Sheet, transformat în id.
function accountIdOf(b, m) {
  const def = m.entryDefaults || {};
  if (def.account) return def.account;
  const raw = String(b.account || '').trim().toLowerCase();
  if (!raw) return '';
  const acc = (store.state.accounts || []).find(a => String(a.name || '').trim().toLowerCase() === raw || String(a.id || '').toLowerCase() === raw);
  return acc ? acc.id : '';
}

// O scadență a unei facturi, așa cum o compară potrivirea cu registrul.
export function billOccurrence(b) {
  const m = meta(b).m;
  const date = m.reminderDue || b.due;
  const def = m.entryDefaults || {};
  const amount = def.amount !== undefined && def.amount !== null && def.amount !== '' ? def.amount : b.amount;
  return {
    key: 'bill-review-v1:' + b.id + '@' + date,
    id: 'billreview_' + b.id + '_' + date,
    source: 'bill-review-v1:' + b.id + '@' + date,
    billId: b.id,
    name: b.name,
    date,
    amount,
    currency: def.currency || b.currency || '',
    account: accountIdOf(b, m),
    toAccount: def.toAccount || '',
    // Banii care intră într-un cont de investiții se mută între conturi, nu sunt cheltuială (Lucian, 26 dec).
    type: investmentDestination(def.toAccount) && (def.type || 'cheltuiala') === 'cheltuiala' ? 'investitie' : (def.type || 'cheltuiala'),
    category: def.category || (hasCategory(b.category) ? b.category : ''),
    bill: b
  };
}

const billList = state => (state.bills || []).filter(b => b && b.due && b.status !== 'oprita' && meta(b).m.agenda !== false);

// Toate facturile deodată: un singur rând din registru nu poate închide două carduri.
export function billStates(state) {
  const occ = billList(state).map(billOccurrence);
  const matched = matchOccurrences(occ, state);
  const out = new Map();
  occ.forEach(o => {
    let st = matched.get(o.key) || { status: 'open' };
    // Starea ținută în metadatele facturii (agenda-v1.occurrences), comună pentru ambele telefoane.
    const mark = (meta(o.bill).m.occurrences || {})[o.date];
    if (mark && mark.state) {
      if (mark.state === 'recorded') st = { status: 'recorded', how: 'confirmed', row: (state.expenses || []).find(r => r.id === mark.ref) || st.row || null, at: mark.at };
      else if (mark.state === 'verified' || mark.state === 'skipped') st = { status: mark.state, at: mark.at };
    }
    const pending = (state.pendingQueue || []).some(x => { const op = x.op || x; const tx = op.expense || op.transfer || {}; return tx.id === o.id || tx.source === o.source; });
    if (pending && st.status !== 'verified' && st.status !== 'skipped') out.set(o.billId, { status: 'pending', occurrence: o });
    else out.set(o.billId, { ...st, occurrence: o });
  });
  return out;
}

const OPEN_STATUSES = new Set(['open', 'mismatch', 'ambiguous']);

// Compatibil cu apelurile existente: întoarce doar starea, calculată pe toate facturile.
export function billOccurrenceState(b, state) {
  const st = billStates(state || store.state).get(b.id);
  return st ? st.status : 'open';
}

const accName = id => (store.state.accounts || []).find(a => a.id === id)?.name || id || '';

// Trimiterea la rândul găsit, pe înțelesul omului: data, suma, conturile, descrierea.
function rowRef(row) {
  if (!row) return '';
  const parts = [fmtDate(row.date), money(row.amount, row.currency), [accName(row.account), row.toAccount ? accName(row.toAccount) : ''].filter(Boolean).join(' → ')];
  if (row.description) parts.push(String(row.description).slice(0, 90));
  return parts.filter(Boolean).map(esc).join(' · ');
}

function row(b, t, states) {
  const mm = meta(b), noteText = mm.note;
  const links = [...new Set([...(Array.isArray(mm.m.taskUrls) ? mm.m.taskUrls.filter(u => /^https:\/\/tasks\.google\.com\//.test(String(u))) : []), ...(noteText.match(TASKS_RE) || [])])];
  const text = noteText.replace(TASKS_RE, '').replace(/[ \t]*[|·-]?[ \t]*$/gm, '').replace(/\n{2,}/g, '\n').trim();
  const st = (states && states.get(b.id)) || billStates(store.state).get(b.id) || { status: 'open' };
  const state = st.status || 'open';
  const occ = st.occurrence || billOccurrence(b);
  const r = state === 'recorded' ? { text: 'Înregistrată', cls: 'ok' }
    : state === 'verified' ? { text: 'Verificată', cls: 'ok' }
    : state === 'skipped' ? { text: 'Sărită', cls: '' }
    : state === 'pending' ? { text: 'În curs de sincronizare', cls: '' }
    : rel(occ.date, t);
  const unknown = mm.m.amountKind === 'unknown' || !(Number(occ.amount) > 1);
  const amount = unknown ? '<span class="mb-amt mb-unk">sumă de confirmat</span>' : `<span class="mb-amt">${esc(money(occ.amount, occ.currency))} <i>reper</i></span>`;
  const ver = /^\d{4}-\d{2}-\d{2}$/.test(String(mm.m.verifiedAt || '')) ? 'verificat ' + new Intl.DateTimeFormat('ro-RO', { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(mm.m.verifiedAt + 'T12:00:00Z')) : '';
  const metaTxt = [FREQ[b.frequency] || b.frequency, b.merchant, b.account, ver].filter(Boolean).map(esc).join(' · ');
  const k = kind(b);
  const closed = state === 'recorded' || state === 'verified' || state === 'skipped';
  const mismatch = state === 'mismatch' && st.candidate ? st.candidate : null;
  const ambiguous = state === 'ambiguous' && Array.isArray(st.candidates) ? st.candidates : [];
  const found = state === 'recorded' && st.row
    ? `<div class="mb-ref"><b>${st.how === 'confirmed' ? 'Confirmat de tine' : 'Găsit în registru'}:</b> ${rowRef(st.row)}</div>`
    : '';
  const hint = mismatch
    ? `<div class="mb-hint"><b>Am găsit ${esc(money(mismatch.row.amount, mismatch.row.currency))} pe ${esc(fmtDate(mismatch.row.date))}</b>${mismatch.row.description ? ' · ' + esc(String(mismatch.row.description).slice(0, 80)) : ''}, diferență ${esc(money(Math.abs(mismatch.diff), mismatch.row.currency))} față de reper. Cardul rămâne de confirmat.<div class="btn-row"><button type="button" class="mb-link" data-mb-match="${esc(b.id)}" data-mb-ref="${esc(mismatch.row.id)}">E aceeași plată</button></div></div>`
    : '';
  const choices = ambiguous.length
    ? `<div class="mb-hint"><b>${ambiguous.length} plăți cu suma potrivită în interval.</b> Alege-o pe cea adevărată.${ambiguous.slice(0, 4).map(c => `<div class="btn-row"><button type="button" class="mb-link" data-mb-match="${esc(b.id)}" data-mb-ref="${esc(c.row.id)}">${esc(fmtDate(c.row.date))} · ${esc(money(c.row.amount, c.row.currency))}${c.row.toAccount ? ' → ' + esc(accName(c.row.toAccount)) : ''}</button></div>`).join('')}</div>`
    : '';
  const actions = closed || state === 'pending'
    ? `<span class="mb-link" role="status">${state === 'recorded' ? 'Înregistrată în Cheltuieli' : state === 'verified' ? 'Verificată, fără sumă' : state === 'skipped' ? 'Sărită luna asta' : 'În așteptare pe dispozitiv. Nu introduce din nou.'}</span>`
    : `<button type="button" class="mb-link" data-mb-open="${esc(b.id)}">Înregistrează</button>${unknown ? `<button type="button" class="mb-link" data-mb-verify="${esc(b.id)}">Verificat</button>` : ''}<button type="button" class="mb-link" data-mb-skip="${esc(b.id)}">Omite scadența</button>`;
  return `<li class="mb-row" data-mb-entry="${esc(b.id)}">
    <div class="mb-top"><button type="button" class="mb-name" ${!closed && state !== 'pending' ? `data-mb-open="${esc(b.id)}"` : ''} style="border:0;background:none;color:inherit;font:inherit;font-weight:700;text-align:left;padding:0;cursor:pointer">${esc(b.name)} <small aria-hidden="true">✎</small></button>${amount}</div>
    <div class="mb-mid"><span class="mb-kind mb-${k}" title="${esc(KIND[k][1])}">${KIND[k][0]}</span>${catChip(occ.category, occ.type)}<span class="mb-due ${r.cls}">${esc(r.text)}</span><span class="mb-meta">${metaTxt}</span></div>
    ${text ? `<div class="mb-note">${esc(text)}</div>` : ''}
    ${found}${hint}${choices}
    ${actions}
    <button type="button" class="mb-link" data-mb-edit="${esc(b.id)}">Editează recurența</button>
    ${links.map((l, i) => `<a class="mb-link" href="${esc(l)}" target="_blank" rel="noopener">Task${links.length > 1 ? ' ' + (i + 1) : ''} ↗</a>`).join('')}
  </li>`;
}

function grouped(list, t, states) {
  const days = [];
  list.forEach(b => { let g = days[days.length - 1]; if (!g || g.due !== b.due) days.push(g = { due: b.due, items: [] }); g.items.push(b); });
  return days.map(g => `<div class="mb-day"><h3 class="mb-dayh">${esc(fmtDate(g.due))} <span class="mb-count">${g.items.length}</span></h3><ul class="mb-list">${g.items.map(b => row(b, t, states)).join('')}</ul></div>`).join('');
}

// Dashboard shortcut only: how many bills still need attention. The agenda itself is rendered by
// renderDatedAgenda, which also carries the history of closed occurrences.
function build() {
  const t = today();
  const states = billStates(store.state);
  const all = billList(store.state).slice().sort((x, y) => (x.due < y.due ? -1 : x.due > y.due ? 1 : 0));
  const status = b => (states.get(b.id) || {}).status || 'open';
  const dateOf = b => (states.get(b.id) || {}).occurrence?.date || b.due;
  const open = all.filter(b => OPEN_STATUSES.has(status(b)));
  const payer = b => kind(b) !== 'auto';
  const near = open.filter(b => dayNum(dateOf(b)) - dayNum(t) <= 31);
  const dueSoon = near.filter(b => payer(b) && dayNum(dateOf(b)) >= dayNum(t) && dayNum(dateOf(b)) - dayNum(t) <= 7);
  const late = near.filter(b => payer(b) && dateOf(b) < t);
  return { html: '', sig: JSON.stringify([t, all.map(b => [b.id, b.due, status(b)])]), dueSoon: dueSoon.length, late: late.length };
}

// One date-first agenda for both private-sheet reminders and review occurrences.
// Presentation only: existing entry handlers and save paths remain unchanged.
export function renderDatedAgenda(reviews = [], { rules = [] } = {}) {
  const t = today();
  const states = billStates(store.state);
  const bills = billList(store.state);
  const status = b => (states.get(b.id) || {}).status || 'open';
  const occDate = b => (states.get(b.id) || {}).occurrence?.date || b.due;
  const open = bills.filter(b => OPEN_STATUSES.has(status(b)));
  const pending = bills.filter(b => status(b) === 'pending');
  const items = [...open.map(b => ({ date: occDate(b), name: b.name || '', html: `<ul class="mb-list">${row(b,t,states)}</ul>` })), ...reviews]
    .sort((a,b) => a.date.localeCompare(b.date) || a.name.localeCompare(b.name,'ro'));
  const groups = [];
  items.forEach(item => { let g=groups[groups.length-1]; if(!g || g.date!==item.date)groups.push(g={date:item.date,items:[]}); g.items.push(item); });
  const renderGroups = gs => gs.map(g => `<section class="mb-day" data-agenda-date="${esc(g.date)}"><h3 class="mb-dayh">${g.date===t?'Azi · ':''}${esc(fmtDate(g.date))} <span class="mb-count">${g.items.length}</span></h3>${g.items.map(i=>i.html).join('')}</section>`).join('');
  const near = groups.filter(g => dayNum(g.date)-dayNum(t)<=31), later=groups.filter(g => dayNum(g.date)-dayNum(t)>31);
  let html = `<section class="card mb-card" data-dated-agenda="1"><div class="card-header"><div><h2 class="card-title">Scadențe pe date</h2><div class="card-sub">Facturi, investiții și transferuri împreună, după data scadenței. MANUAL = tu plătești. AUTO = banca debitează, tu verifici suma și conturile înainte de Înregistrează. Nimic nu se plătește sau înregistrează automat. Un card se închide singur când plata e deja în registru.</div></div></div>`;
  html += near.length ? renderGroups(near) : '<p class="card-sub">Nicio scadență de verificat în următoarele 31 de zile.</p>';
  if(later.length)html += `<details class="mb-more"><summary>Mai târziu (${later.reduce((n,g)=>n+g.items.length,0)})</summary>${renderGroups(later)}</details>`;
  if(pending.length)html += `<div class="mb-pastbox"><h3>În curs de sincronizare (${pending.length})</h3>${grouped(pending.slice().sort((a,b)=>occDate(a).localeCompare(occDate(b))),t,states)}</div>`;
  html += renderClosedRecent(states);
  return html + '<p class="card-sub">Data trecută nu înseamnă plătit sau neplătit. Taskurile se verifică și se bifează separat.</p></section>';
}

// Scadențele închise pentru că plata există deja în registru: se vede că s-au închis și pe ce rând.
export function renderClosedRecent(states) {
  const t = today();
  const rows = billList(store.state)
    .map(b => ({ b, st: states.get(b.id) }))
    .filter(x => x.st && (x.st.status === 'recorded' || x.st.status === 'verified' || x.st.status === 'skipped') && x.st.occurrence && dayNum(t) - dayNum(x.st.occurrence.date) <= 31)
    .sort((a, c) => c.st.occurrence.date.localeCompare(a.st.occurrence.date));
  if (!rows.length) return '';
  return `<details class="mb-more" data-mb-closed="1"><summary>Închise recent (${rows.length})</summary><p class="card-sub">Înregistrat = are rând în registru. Verificat = ai citit extrasul, card fără sumă. Sărit = nu se plătește luna asta. Toate lasă recurența activă, cu aceeași scadență, și nimic nu s-a scris în registru.</p><ul class="mb-hist">${rows.map(({ b, st }) => `<li class="mb-hist-row"><span class="mb-state mb-state-${esc(st.status)}">${st.status === 'recorded' ? 'Înregistrat' : st.status === 'verified' ? 'Verificat' : 'Sărit'}</span><span class="mb-hist-date">${esc(fmtDate(st.occurrence.date))}</span><b>${esc(b.name)}</b><span class="mb-hist-detail">${st.row ? rowRef(st.row) : ''}</span></li>`).join('')}</ul></details>`;
}

export function installManualBills() {
  const root = document.querySelector('#view-root');
  if (!root) return;
  const apply = () => {
    const view = document.querySelector('.nav-item.active, .side-btn.active')?.dataset.view;
    const ex = root.querySelector('[data-mb]');
    const exb = root.querySelector('[data-mb-banner]');
    if (view !== 'recurrences' && view !== 'dashboard') { ex?.remove(); exb?.remove(); return; }
    if (view === 'recurrences') { ex?.remove(); exb?.remove(); return; }
    const b = build();
    if (view === 'dashboard') {
      ex?.remove();
      const n = b.dueSoon;
      const key = b.sig + '|d';
      if (!(store.state.bills || []).length) { exb?.remove(); return; }
      if (exb && exb.dataset.sig === key) return;
      exb?.remove();
      const btn = document.createElement('button');
      btn.className = 'mb-banner'; btn.dataset.mbBanner = '1'; btn.dataset.sig = key; btn.dataset.view = 'recurrences';
      btn.textContent = `🧾 Facturi pe date: ${n} ${n === 1 ? 'scadență' : 'scadențe'} în 7 zile${b.late ? `, ${b.late} cu data trecută de verificat în Tasks` : ''} (reminder, nu sold)`;
      root.prepend(btn);
      return;
    }
    exb?.remove();
    if (ex && ex.dataset.sig === b.sig) return;
    ex?.remove();
    const tpl = document.createElement('div');
    tpl.innerHTML = b.html;
    const el = tpl.firstElementChild;
    el.dataset.sig = b.sig;
    if (ex) { const open = [...ex.querySelectorAll('details')].map(d => d.open); [...el.querySelectorAll('details')].forEach((d, i) => { d.open = !!open[i]; }); }
    root.prepend(el);
  };
  new MutationObserver(apply).observe(root, { childList: true });
  setInterval(apply, 1500);
  apply();
}
installManualBills();

// A bill tap prepares a transaction only. Tasks and bill dates are never mutated here.
function openBillEntry(id, editing=false) {
  const b=(store.state.bills||[]).find(x=>x.id===id); if(!b){say('Factura nu mai există în copia locală. Apasă Reîncarcă pe ecranul Recurențe.');return;}
  const mm=meta(b);
  if(!editing && billOccurrenceState(b,store.state)!=='open'){say('Scadența asta e deja închisă. Deschide Închise recent ca să vezi de ce; nu se introduce a doua oară.');return;}
  if(mm.m.ruleId&&!editing){const ruleButton=[...document.querySelectorAll('[data-rr-open]')].find(x=>x.dataset.rrOpen===mm.m.ruleId);if(ruleButton){ruleButton.click();return;}}
  const defaults=mm.m.entryDefaults||{};
  const occurrence=mm.m.reminderDue||b.due, source='bill-review-v1:'+b.id+'@'+occurrence;
  const requestId='billreview_'+b.id+'_'+occurrence;
  const known=()=>store.state.expenses.some(x=>x.id===requestId||x.source===source)||(store.state.pendingQueue||[]).some(x=>(x.expense||x.transfer||{}).id===requestId);
  const el=document.createElement('dialog');el.className='mb-entry-dialog';
  el.style.cssText='width:min(94vw,560px);max-height:90dvh;overflow:auto;border:1px solid var(--border);border-radius:16px;padding:20px;background:var(--surface,#fff);color:var(--text);box-sizing:border-box';
  const accounts=(store.state.accounts||[]).filter(a=>!a.archived&&a.status!=='arhivat'&&(!store.isAccountVisible||store.isAccountVisible(a)));
  const categories=(store.state.categories||[]).filter(c=>c.active!==false).sort((a,b)=>a.name.localeCompare(b.name,'ro',{sensitivity:'base'}));
  const options=(arr,label,sel)=>'<option value="">Alege</option>'+arr.map(x=>`<option value="${esc(x.id)}" ${x.id===sel?'selected':''}>${esc(label(x))}</option>`).join('');
  const account=accounts.find(a=>a.id===(defaults.account||b.account));
  const unknown=mm.m.amountKind==='unknown'||!(Number(b.amount)>1);
  el.innerHTML=`<form class="form-grid"><div class="btn-row" style="justify-content:space-between;position:sticky;top:-20px;z-index:2;margin:-20px -20px 0;padding:16px 20px 10px;background:var(--surface,#fff);border-bottom:1px solid var(--border)"><h3 style="margin:0">${editing?'Editează recurența':'Înregistrează'}: ${esc(b.name)}</h3><button type="button" data-mb-close class="btn btn-secondary" aria-label="Închide">✕</button></div><p class="card-sub">Ajustează datele din plata reală. Nimic nu se înregistrează până nu confirmi. Nu inițiază o plată și nu bifează taskul.</p>${!editing&&known()?'<p role="alert">Această scadență are deja o înregistrare sau o cerere în așteptare. Verifică în Cheltuieli, fără să o introduci din nou.</p>':''}<div class="field"><label>Tip</label><select class="input" name="type" required><option value="">Alege tipul înregistrării</option><option value="cheltuiala">Cheltuială</option><option value="venit">Venit</option><option value="transfer">Transfer între conturi</option><option value="investitie">Investiție</option></select></div><div class="field"><label>Sumă</label><input class="input" name="amount" type="number" inputmode="decimal" step="0.01" min="0.01" required value="${defaults.amount!=null?esc(defaults.amount):unknown?'':esc(b.amount)}"></div><div class="field"><label>Cont</label><select class="input" name="account" required>${options(accounts,a=>a.name+' ('+a.currency+')',account?.id)}</select></div><div class="field" data-mb-destination hidden><label>Cont destinație</label><select class="input" name="toAccount">${options(accounts,a=>a.name+' ('+a.currency+')','')}</select><label>Suma primită (din extras, în moneda destinației)</label><input class="input" name="toAmount" type="number" step="0.01" min="0.01"></div><p class="card-sub" data-mb-currency>Reperul facturii: ${esc(b.currency||'monedă de confirmat')}. Verifică suma în moneda contului ales. Nu calculăm conversia.</p><div class="field"><label>Categorie</label><input class="input" name="categorySearch" type="search" placeholder="Caută categorie…" autocomplete="off"><select class="input" name="category">${options(categories,c=>(c.emoji||'')+' '+c.name,defaults.category||b.category)}</select></div><div class="field"><label>Data tranzacției</label><input class="input" name="date" type="date" required value="${today()}"></div><div class="field"><label>Descriere (opțional)</label><input class="input" name="description" value="${esc(defaults.description??b.name)}"></div><div class="field"><label>Metodă plată</label><select class="input" name="method"><option value="">Alege</option>${(store.state.settings.paymentMethods||['Card','Transfer bancar','Numerar']).map(x=>`<option value="${esc(x)}">${esc(x)}</option>`).join('')}</select></div><p class="card-sub" style="white-space:pre-wrap">${esc(mm.note.replace(TASKS_RE,''))}</p><p role="status" data-mb-status></p><div class="btn-row"><button type="button" class="btn btn-secondary" data-mb-close data-mb-cancel>Renunță</button><button class="btn btn-primary" type="submit" ${!editing&&known()?'disabled':''}>${editing?'Salvează recurența':'Înregistrează'}</button></div></form>`;
  document.body.append(el);el.showModal();const form=el.querySelector('form'),status=el.querySelector('[data-mb-status]'),submit=form.querySelector('[type=submit]');
  let busy=false,session=null;
  const occType=billOccurrence(b).type;if(occType)form.elements.type.value=occType;if(defaults.method)form.elements.method.value=defaults.method;if(defaults.toAccount)form.elements.toAccount.value=defaults.toAccount;if(defaults.toAmount)form.elements.toAmount.value=defaults.toAmount;
  if(editing){form.elements.date.closest('.field').hidden=true;el.querySelector('.card-sub').textContent='Salvezi setările pentru lunile următoare. Nu creează tranzacții, nu schimbă scadența și nu confirmă plata.';}
  form.elements.categorySearch.oninput=()=>{const sel=form.elements.category,current=sel.value,q=form.elements.categorySearch.value.toLocaleLowerCase('ro');sel.innerHTML=options(categories.filter(c=>c.id===current||c.name.toLocaleLowerCase('ro').includes(q)),c=>(c.emoji||'')+' '+c.name,current);};
  el.querySelectorAll('[data-mb-close]').forEach(x=>x.onclick=()=>{if(!busy){el.close();el.remove();}});
  el.addEventListener('cancel',e=>{if(busy)e.preventDefault();else el.remove();});
  form.elements.account.onchange=()=>{const a=accounts.find(x=>x.id===form.elements.account.value);el.querySelector('[data-mb-currency]').textContent=a?'Suma va fi în '+a.currency+'. Reperul facturii: '+(b.currency||'necunoscut')+'. Verifică suma reală; nu calculăm conversia.':'Alege contul din care s-a plătit.';};
  form.elements.type.onchange=()=>{el.querySelector('[data-mb-destination]').hidden=!['transfer','investitie'].includes(form.elements.type.value);};
  form.elements.type.onchange();
const done=msg=>{const t=document.createElement('div');t.setAttribute('role','status');t.textContent=msg;t.style.cssText='position:fixed;left:50%;bottom:84px;transform:translateX(-50%);max-width:90vw;padding:12px 16px;border-radius:12px;background:#111827;color:#fff;font-size:14px;z-index:2147483647;box-shadow:0 4px 16px rgba(0,0,0,.3)';document.body.append(t);setTimeout(()=>t.remove(),4500);try{el.close();}catch{}el.remove();};
  form.onsubmit=async e=>{e.preventDefault();if(busy)return;if(!editing&&known()&&!session){status.textContent='Scadență deja înregistrată sau în așteptare.';say('Scadența are deja o înregistrare sau o cerere în așteptare. Verifică în Cheltuieli, fără să o introduci din nou.',9000);submit.disabled=true;return;}
    const a=accounts.find(x=>x.id===form.elements.account.value);if(!a){status.textContent='Alege contul din care s-a plătit.';say('Alege contul din care s-a plătit.');return;}
    const type=form.elements.type.value,isTransfer=['transfer','investitie'].includes(type),dst=accounts.find(x=>x.id===form.elements.toAccount.value),received=Number(form.elements.toAmount.value);if(isTransfer&&(!dst||dst.id===a.id||!(received>0))){status.textContent='Alege un cont destinație diferit și suma primită din extras. Nu estimăm conversia.';return;}
    busy=true;submit.disabled=true;form.querySelectorAll('[data-mb-cancel]').forEach(x=>x.disabled=true);status.textContent='Se păstrează aceeași cerere, fără dublare…';
    try{if(editing){const {saveBillDefaults}=await import('./sheets-api.js');const connection=store.state.connection;const result=await saveBillDefaults(connection.webAppUrl,connection.pin,b.id,{type,amount:Number(form.elements.amount.value),account:a.id,category:form.elements.category.value,description:form.elements.description.value,method:form.elements.method.value,toAccount:isTransfer?dst.id:'',toAmount:isTransfer?received:null},b.note||'');store.state.bills=result.bills;store.persist();busy=false;done('Recurența a fost salvată. Nu s-a înregistrat nicio tranzacție.');return;}session=session||(await import('./transaction-save.js')).createTransactionSaveSession(store,{requestId});
      const result=await session.save({date:form.elements.date.value,type,toAccount:isTransfer?dst.id:'',toAmount:isTransfer?received:null,amount:Number(form.elements.amount.value),currency:a.currency,account:a.id,category:form.elements.category.value,description:form.elements.description.value,method:form.elements.method.value,merchant:b.merchant||'',source,bill:b.id});
      status.textContent=['confirmed','local','pending'].includes(result.status)?(result.status==='confirmed'?'Înregistrat. Taskul și data facturii au rămas neschimbate.':result.status==='pending'?'Păstrat pe dispozitiv, se trimite în fundal. Nu introduce din nou.':'Salvat pe acest dispozitiv.'):(result.message||'Salvare neconfirmată. Verifică sincronizarea, fără o cerere nouă.');
      if(['confirmed','local','pending'].includes(result.status)){busy=false;done(result.status==='confirmed'?'Înregistrat. Taskul și data facturii au rămas neschimbate.':result.status==='pending'?'Păstrat pe dispozitiv, se trimite în fundal. Nu introduce din nou.':'Salvat pe acest dispozitiv.');return;}
      form.querySelectorAll('input,select').forEach(x=>x.disabled=true);
    }catch(err){status.textContent=err.message;say('Nu s-a salvat: '+err.message,9000);submit.disabled=false;form.querySelectorAll('[data-mb-cancel]').forEach(x=>x.disabled=false);}finally{busy=false;}
  };
}

// Starea unei scadențe se ține în metadatele facturii, în Sheet, ca să se vadă la fel pe ambele telefoane.
// Nu scrie în registru și nu atinge suma, scadența sau contul facturii.
async function markBill(id, state, ref) {
  const b = (store.state.bills || []).find(x => x.id === id);
  if (!b) return;
  const c = store.state.connection || {};
  try {
    const { saveBillOccurrenceState } = await import('./sheets-api.js');
    const res = await saveBillOccurrenceState(c.webAppUrl, c.pin, b.id, billOccurrence(b).date, state, ref || '', b.note || '');
    if (Array.isArray(res.bills)) { store.state.bills = res.bills; store.emit(); say(state === 'skipped' ? 'Scadența a fost omisă luna asta. Recurența rămâne activă.' : state === 'verified' ? 'Scadența a fost marcată verificată, fără sumă.' : 'Scadența a fost legată de rândul ales.'); } else say('Serverul nu a trimis lista actualizată. Reîncarcă înainte de a continua.');
  } catch (e) {
    say('Nu s-a putut salva starea scadenței: ' + e.message, 9000);
  }
}
document.addEventListener('click', async e => {
  const verify = e.target.closest('[data-mb-verify]');
  if (verify) { e.preventDefault(); e.stopPropagation(); await markBill(verify.dataset.mbVerify, 'verified'); return; }
  const skip = e.target.closest('[data-mb-skip]');
  if (skip) {
    e.preventDefault(); e.stopPropagation();
    const b = (store.state.bills || []).find(x => x.id === skip.dataset.mbSkip);
    if (b && confirm(`Omiți scadența din ${fmtDate(billOccurrence(b).date)} pentru ${b.name}? Nu se înregistrează nimic; recurența rămâne activă.`)) await markBill(b.id, 'skipped');
    return;
  }
  const match = e.target.closest('[data-mb-match]');
  if (match) { e.preventDefault(); e.stopPropagation(); await markBill(match.dataset.mbMatch, 'recorded', match.dataset.mbRef); return; }
});
document.addEventListener('click',e=>{const edit=e.target.closest('[data-mb-edit]');if(edit){openBillEntry(edit.dataset.mbEdit,true);return;}const btn=e.target.closest('[data-mb-open]');const row=e.target.closest('[data-mb-entry]');if(!btn&&(!row||e.target.closest('a,button,input,select,textarea')))return;openBillEntry(btn?btn.dataset.mbOpen:row.dataset.mbEntry);});
