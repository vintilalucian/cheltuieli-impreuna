import { readRecurrences, saveRecurrence, deleteRecurrence, skipRecurrenceOccurrence, savePushSubscription, removePushSubscription } from './sheets-api.js';
import { createTransactionSaveSession } from './transaction-save.js';
import { store } from './store.js';
import { ruleMethodLabel, renderDatedAgenda, catChip, methodChip, billListRows, ruleMethodKind } from './manual-bills.js';
import { matchOccurrences, isClosed, knownAmount, ledgerRows, previousOccurrence } from './recurrence-match.js';

// Review-before-post. A due occurrence is only a card. Nothing reaches the ledger until the user taps "Înregistrează",
// and then it goes through the same save pipeline as a manual entry, with a stable ID and source for the occurrence.
const esc = v => String(v ?? '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
const unitLabel = {day:'zi',week:'săptămână',month:'lună',year:'an'};
const unitPlural = {day:'zile',week:'săptămâni',month:'luni',year:'ani'};
const every = r => { const n=Number(r.interval)||1; if(r.unit==='day'&&n===1) return 'în fiecare zi'; return n>1 ? `la ${n} ${unitPlural[r.unit]||r.unit}` : `la ${unitLabel[r.unit]||r.unit}`; };
const typeLabel = {cheltuiala:'Cheltuială',venit:'Venit',transfer:'Transfer',investitie:'Investiție'};
const fmtDate = s => s ? new Intl.DateTimeFormat('ro-RO',{dateStyle:'medium',timeZone:'Europe/Brussels'}).format(new Date(s+'T12:00:00Z')) : 'Fără altă scadență';
const money = (n,c) => { try { return new Intl.NumberFormat('ro-RO',{style:'currency',currency:c||'EUR'}).format(Number(n)||0); } catch { return `${n} ${c||''}`; } };
const daysLate = (today,date) => Math.round((Date.parse(today+'T12:00:00Z')-Date.parse(date+'T12:00:00Z'))/86400000);
let pendingCount = 0;
export const getPendingReviewCount = () => pendingCount;
const urlKey = k => { const p='='.repeat((4-k.length%4)%4), b=(k+p).replace(/-/g,'+').replace(/_/g,'/'), r=atob(b); return Uint8Array.from([...r].map(ch=>ch.charCodeAt(0))); };

export function createRecurrenceView({ context, refresh, notify }) {
  let data=null, error='', busy=false, saving=false, selected='', editing=false, draft=null, ownerKey='', epoch=0, early=null;
  const drafts={}, cardErrors={}, done=new Set(), sessions={};
  const connected = () => Boolean(context().connection.webAppUrl && context().connection.pin && !context().isDemoMode);
  const auth = () => [context().connection.webAppUrl, context().connection.pin];
  const accounts = () => (context().accounts||[]).filter(a=>!a.archived && a.status!=='arhivat');
  const accObj = id => (context().accounts||[]).find(a=>a.id===id);
  const accountName = id => accObj(id)?.name || id || 'Neselectat';
  const rule = () => data?.rules?.find(r=>r.id===selected);
  const identity = () => { const c=context(); return [c.connection.webAppUrl,c.connection.pin,c.isDemoMode,c.activePartner||'',c.activeEmail||''].join('|'); };
  function syncOwner() { const key=identity(); if(key!==ownerKey){ownerKey=key;epoch++;data=null;error='';busy=false;selected='';editing=false;draft=null;early=null;Object.keys(drafts).forEach(k=>delete drafts[k]);done.clear();pendingCount=0;} }
  async function request(action,...args) { syncOwner(); const token=epoch, result=await action(...auth(),...args); syncOwner(); if(token!==epoch)throw Object.assign(new Error('Conexiunea s-a schimbat.'),{stale:true}); return result; }
  function setData(state) { data=state; pendingCount=pendingItems().length; }
  function fail(e) { error=e.message; notify('Recurențe: '+error,5500); }
  async function perform(fn) { syncOwner(); if(busy)return; const token=epoch; busy=true;error='';refresh();try{await fn();}catch(e){if(!e.stale&&token===epoch)fail(e);}finally{if(token===epoch){busy=false;refresh();}} }
  async function load() { syncOwner(); if(!connected())return; return perform(async()=>{setData((await request(readRecurrences)).recurrenceState);}); }
  // Potrivirea se face pe registrul deja încărcat: rândul scris chiar de scadență, apoi sumă + cont + dată.
  // Nu scrie nimic; doar spune care carduri sunt deja închise de o tranzacție existentă.
  function reviewMatch() { return matchOccurrences(data?.review || [], context()); }
  const known = id => (context().expenses||[]).some(x=>x.id===id) || (context().pendingQueue||[]).some(o=>(o.op||o).expense?.id===id || (o.op||o).transfer?.id===id);
  const OPEN = new Set(['open','mismatch','ambiguous']);
  function pendingItems() {
    const st = reviewMatch();
    return (data?.review||[]).filter(i => !done.has(i.key) && !known(i.id) && OPEN.has((st.get(i.key)||{status:'open'}).status));
  }

  // Early entry ("Introdu acum"): registers a FUTURE occurrence now. It uses the same stable id/source as the due card,
  // so once it exists in the ledger the occurrence is settled and no card appears at the due date.
  function occAt(r,n){ const [y,m,d]=r.startDate.split('-').map(Number), k=n*(Number(r.interval)||1);
    if(r.unit==='day') return new Date(Date.UTC(y,m-1,d+k,12)).toISOString().slice(0,10);
    if(r.unit==='week') return new Date(Date.UTC(y,m-1,d+k*7,12)).toISOString().slice(0,10);
    const t=y*12+m-1+k*(r.unit==='year'?12:1), yy=Math.floor(t/12), mm=t%12+1, dim=new Date(Date.UTC(yy,mm,0,12)).getUTCDate();
    return `${String(yy).padStart(4,'0')}-${String(mm).padStart(2,'0')}-${String(Math.min(d,dim)).padStart(2,'0')}`; }
  const occId = (r,date) => 'review_'+r.id+'_'+date;
  function upcoming(r,limit) { const out=[], sk=Array.isArray(r.skipped)?r.skipped:[];
    if(!r||r.status!=='active'||!r.startDate||!data) return out;
    for(let n=0;n<10000&&out.length<limit;n++){ const d=occAt(r,n);
      if((r.maxOccurrences&&n>=r.maxOccurrences)||(r.endDate&&d>r.endDate)) break;
      if(d<=data.today||sk.includes(d)||known(occId(r,d))) continue; out.push(d); }
    return out; }
  const nextOcc = r => upcoming(r,1)[0] || (r.status==='active'?'':r.nextDate);
  function earlyItem(r,date) { return {key:'review-v1:'+r.id+'@'+date,id:occId(r,date),source:'review-v1:'+r.id+'@'+date,ruleId:r.id,date,entryDate:data.today,state:'early',name:r.name,note:r.note,type:r.type,amount:r.amount,currency:r.currency,account:r.account,toAccount:r.toAccount||'',toAmount:r.toAmount,category:r.category||'',merchant:r.merchant||'',method:r.method||''}; }
  const findItem = key => (data?.review||[]).find(x=>x.key===key) || (early&&early.item.key===key?early.item:null);
  function startEarly(r) { const o=upcoming(r,4); if(!o.length){error='Nu mai există scadențe viitoare neînregistrate pentru această recurență.';refresh();return;} error=''; early={ruleId:r.id,occ:o[0]}; early.item=earlyItem(r,o[0]); refresh(); }
  function earlyView() {
    const r=data.rules.find(x=>x.id===early.ruleId); if(!r){early=null;return render();}
    const o=upcoming(r,4); if(!o.includes(early.occ)) early.occ=o[0]||early.occ;
    if(early.item.date!==early.occ) early.item=earlyItem(r,early.occ);
    const sel=`<div class="field"><label>Ce scadență înregistrezi acum</label><select class="input" id="rr-early-occ">${o.map(d=>`<option value="${esc(d)}" ${d===early.occ?'selected':''}>${esc(fmtDate(d))}</option>`).join('')}</select></div>`;
    return `<section class="card"><div class="rr-rule-head"><h2 class="card-title">Introdu acum: ${esc(r.name)}</h2></div><p class="card-sub">Verifici suma, conturile și data, apoi apeși Înregistrează. Scadența aleasă mai jos se consideră rezolvată: la scadență nu mai apare niciun card și nu se înregistrează a doua oară.</p>${sel}</section>`+reviewCard(early.item);
  }
  // Comparația cu scadența anterioară a aceleiași recurențe (ca în TimelyBills): informare, nu avertisment.
  const lastPaid = (i) => { try { return previousOccurrence(i.ruleId, ledgerRows(context()), i); } catch { return null; } };
  const diffLabel = (a, b, cur) => `${money(Math.abs(a - b), cur)} mai ${a < b ? 'puțin' : 'mult'}`;
  function lastLine(i) {
    const p = lastPaid(i);
    if (!p) return '';
    const a = Number(i.amount) || 0, b = Number(p.amount) || 0;
    const tail = Math.abs(a - b) < 0.011 ? 'suma sugerată e aceeași.' : `suma sugerată e cu ${diffLabel(a, b, i.currency)}.`;
    return `<p class="rr-last">Ultima dată: <b>${esc(money(b, p.currency))}</b> pe ${esc(fmtDate(p.date))} — ${esc(tail)}</p>`;
  }
  function vsLastText(i, amount) {
    const p = lastPaid(i);
    if (!p) return '';
    const a = Number(String(amount == null ? '' : amount).replace(',', '.'));
    const b = Number(p.amount) || 0;
    const label = `ultima dată: ${money(b, p.currency)} pe ${fmtDate(p.date)}`;
    if (!Number.isFinite(a) || a <= 0 || Math.abs(a - b) < 0.011) return `La fel ca ${label}.`;
    return `Cu ${diffLabel(a, b, p.currency)} decât ${label}.`;
  }
  // Blocul „posibilă potrivire": toate detaliile rândului găsit, ca să nu mai fie nevoie de altă explicație.
  // Câmpurile care lipsesc pe rând (ex. un transfer nu are comerciant sau categorie) nu se afișează deloc.
  function matchBlock(i, st) {
    const c = st && st.candidate; if (!c || !c.row) return '';
    const row = c.row;
    const catName = (id) => { const o = (context().categories || []).find(x => x.id === id); return o ? `${o.emoji ? o.emoji + ' ' : ''}${o.name}` : (id || ''); };
    const cells = [];
    const cell = (l, v) => { if (v === undefined || v === null || String(v).trim() === '') return; cells.push(`<div><span>${esc(l)}</span><strong>${esc(v)}</strong></div>`); };
    cell('Data', fmtDate(row.date));
    cell('Sumă', money(row.amount, row.currency));
    cell('Comerciant', row.merchant);
    cell('Categorie', row.category ? catName(row.category) : '');
    cell('Tip', typeLabel[row.type] || row.type);
    cell('Cont', accountName(row.account) + (row.toAccount ? ' → ' + accountName(row.toAccount) : ''));
    const diff = Number(c.diff) || 0;
    const diffTxt = Math.abs(diff) < 0.011 ? 'Aceeași sumă ca suma sugerată.' : `Cu ${money(Math.abs(diff), row.currency)} mai ${diff < 0 ? 'puțin' : 'mult'} decât suma sugerată (${money(i.amount, i.currency)}).`;
    return `<div class="rr-match"><div class="rr-match-head"><span class="mb-kind">POSIBILĂ POTRIVIRE</span> în registru</div><div class="rr-match-grid">${cells.join('')}</div>${row.description ? `<p class="rr-match-desc"><b>Descriere:</b> ${esc(String(row.description))}</p>` : ''}<p class="rr-match-diff">${esc(diffTxt)}</p><div class="btn-row"><button type="button" class="btn btn-secondary" role="button" data-view-expense="${esc(row.id)}">Deschide tranzacția</button><button type="button" class="btn btn-secondary" data-rr-same="${esc(i.key)}">E aceeași plată</button></div><p class="rr-match-note">Poți confirma doar plata de azi. Rândul din ${esc(fmtDate(row.date))} se deschide doar pentru verificare; de aici nu se modifică nimic în el.</p></div>`;
  }
  function closedCard(i, st) {
    const row = st.row;
    const ref = row ? `${esc(fmtDate(row.date))} · ${esc(money(row.amount,row.currency))}${row.toAccount?' → '+esc(accountName(row.toAccount)):''}${row.description?' · '+esc(String(row.description).slice(0,80)):''}` : '';
    return `<article class="card rr-review-card rr-closed" data-card="${esc(i.key)}"><div class="rr-rule-head"><strong class="rr-title">${esc(i.name)}</strong><span class="mb-state mb-state-recorded">Înregistrat</span></div><div class="card-sub">${ruleMethodLabel(i.ruleId,i.type)} · ${esc(typeLabel[i.type]||i.type)} · ${esc(fmtDate(i.date))} · ${st.how==='exact'?'înregistrat din aplicație':'plata există deja în registru'}</div>${ref?`<div class="mb-ref">${ref}</div>`:''}</article>`;
  }
  function reviewCard(i, st) {
    const st0 = st || reviewMatch().get(i.key) || { status: 'open' };
    if (st0.status === 'recorded') return closedCard(i, st0);
    const d=drafts[i.key]||(drafts[i.key]={amount:i.amount,account:accObj(i.account)?accObj(i.account).id:'',toAccount:accObj(i.toAccount)?i.toAccount:'',toAmount:i.toAmount===''||i.toAmount==null?'':i.toAmount,date:i.entryDate||i.date});
    const isE=i.state==='early', late=daysLate(data.today,i.date), cls=isE?'rr-early':i.state==='today'?'rr-due-today':'rr-due-overdue';
    const label=isE?'Mai devreme':i.state==='today'?'Azi':`Întârziat ${late} ${late===1?'zi':'zile'}`;
    const opts=(sel,skip)=>'<option value="">Alege contul</option>'+accounts().filter(a=>a.id!==skip).map(a=>`<option value="${esc(a.id)}" ${sel===a.id?'selected':''}>${esc(a.name)} (${esc(a.currency)})</option>`).join('');
    const cur=accObj(d.account)?.currency||i.currency, k=esc(i.key), isT=i.type==='transfer'||i.type==='investitie', dcur=accObj(d.toAccount)?.currency||'';
    return `<article class="card rr-review-card ${cls}" data-card="${k}"><div class="rr-rule-head"><strong class="rr-title">${esc(i.name)}</strong><strong>${esc(money(i.amount,i.currency))} <small class="card-sub">sugerat</small></strong></div><div class="card-sub">${ruleMethodLabel(i.ruleId,i.type)} · ${esc(typeLabel[i.type]||i.type)} · ${esc(label)} · ${esc(accountName(i.account))}${i.toAccount?' → '+esc(accountName(i.toAccount)):''}</div>`+
      (!isE?`<button type="button" class="mb-link" data-rr-edit="${esc(i.ruleId)}">Editează recurența</button>`:'')+
      lastLine(i)+
      `${matchBlock(i, st0)}${st0.status==='ambiguous'&&Array.isArray(st0.candidates)?`<p class="mb-hint">${st0.candidates.length} plăți cu suma potrivită în interval. Nu se închide singur; verifică în extras.</p>`:''}`+`<details class="mb-more" ${isE||cardErrors[i.key]?'open':''}><summary>Înregistrează</summary>`+
      (i.note?`<details class="mb-more"><summary>Detalii și surse</summary><p class="rr-note" style="white-space:pre-wrap">${esc(i.note)}</p></details>`:'')+
      `<div class="form-grid rr-editor-grid"><div class="field"><label>Sumă (<span data-cur="${k}">${esc(cur)}</span>)</label><input class="input" inputmode="decimal" data-f="amount" data-k="${k}" value="${esc(d.amount)}"><div class="rr-amount-hint" data-vs-last="${k}">${esc(vsLastText(i, d.amount))}</div></div>`+
      `<div class="field"><label>${isT?'Din contul':'Cont'}</label><select class="input" data-f="account" data-k="${k}">${opts(d.account)}</select></div>`+
      (isT?`<div class="field"><label>În contul</label><select class="input" data-f="toAccount" data-k="${k}">${opts(d.toAccount,d.account)}</select></div><div class="field"><label>Suma primită${dcur?' ('+esc(dcur)+')':''}${dcur&&dcur!==cur?'':' (opțional)'}</label><input class="input" inputmode="decimal" data-f="toAmount" data-k="${k}" value="${esc(d.toAmount)}" placeholder="${dcur&&dcur!==cur?'obligatoriu, din extras':''}"></div>`:'')+
      `<div class="field"><label>${isE?'Data tranzacției (scadența: '+esc(fmtDate(i.date))+')':'Data înregistrării'}</label><input class="input" type="date" data-f="date" data-k="${k}" value="${esc(d.date)}"></div></div>`+
      (i.currency!==cur?`<p class="card-sub">Suma sugerată era în ${esc(i.currency)}. Contul ales este în ${esc(cur)}: verifică suma.</p>`:'')+
      (cardErrors[i.key]?`<p class="rr-error" role="alert">${esc(cardErrors[i.key])}</p>`:'')+
      `<div class="btn-row"><button class="btn btn-primary" data-rr-post="${k}" ${busy?'disabled':''}>Înregistrează</button>${isE?`<button class="btn btn-secondary" id="rr-early-cancel">Renunță</button>`:`<button class="btn btn-secondary" data-rr-skip="${k}" ${busy?'disabled':''}>Omite această scadență</button>`}</div></details></article>`;
  }
  function pushSection() {
    const p=data.push||{}, supported='Notification' in window && 'serviceWorker' in navigator && 'PushManager' in window;
    let msg, btn='';
    if(!supported) msg='Acest browser nu permite notificări de la aplicație. Pe iPhone, instalează mai întâi aplicația pe ecranul principal.';
    else if(!p.relayConfigured||!p.vapidPublicKey) msg='Serviciul de notificări nu este încă pornit pe server.';
    else if(Notification.permission==='denied') msg='Notificările sunt blocate pentru aplicație în setările telefonului.';
    else if(p.devices>0 && Notification.permission==='granted') { msg=`Notificările de seară sunt active (${p.devices} ${p.devices===1?'dispozitiv':'dispozitive'}). Primești un mesaj seara, după 19:30, doar când ai scadențe de verificat.`; btn='<button class="btn btn-secondary" id="rr-push-off">Oprește pe acest telefon</button>'; }
    else { msg='Primești seara, după 19:30, o notificare doar când ai scadențe de verificat.'; btn='<button class="btn btn-primary" id="rr-push-on">Activează notificările</button>'; }
    return `<section class="card"><h2 class="card-title">Notificări</h2><p>${esc(msg)}</p>${btn}</section>`;
  }
  function header() { return `<div class="view-head"><div><h1>Recurențe</h1><p class="card-sub">Toate recurențele, indiferent de tip, cu categoria pe fiecare rând. La scadență apare un card de verificat; nimic nu intră în evidență până nu apeși Înregistrează.</p></div><div class="btn-row"><button class="btn btn-secondary" id="rr-refresh" ${busy?'disabled':''}>Reîncarcă</button><button class="btn btn-primary" id="rr-new" ${busy||!data?'disabled':''}>Adaugă recurență</button></div></div>${saving?'<p class="card-sub" role="status">Se salvează recurența… Modificarea se trimite în fundal.</p>':''}`; }
  // ---- Toate recurențele: facturi + reguli, indiferent de tip, cu categoria pe fiecare rând ----
  // Categoria e cea din foaie; unde lipsește (sau nu există în Categorii), rândul arată tipul, ca să se vadă
  // în care grămadă intră: ce iese din conturi sau ce se mută între conturi.
  const catEntity = id => (context().categories || []).find(c => c && (c.id === id || c.name === id));
  const normName = v => String(v || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
  const BILL_PER_MONTH = { 'o-data': 0, saptamanal: 52 / 12, lunar: 1, '2-luni': 0.5, trimestrial: 1 / 3, semestrial: 1 / 6, anual: 1 / 12 };
  const rulePerMonth = r => { const n = Number(r.interval) || 1; if (r.unit === 'day') return 30.44 / n; if (r.unit === 'week') return (52 / 12) / n; if (r.unit === 'year') return 1 / (12 * n); return 1 / n; };
  const eurRate = c => { const cur = store.getCurrency(c), eur = store.getCurrency('EUR'); const r = (Number(cur.rate) || 1) / (Number(eur.rate) || 1); return r > 0 ? r : 1; };
  function allEntries() {
    const bills = billListRows().map(b => ({ ...b, periods: BILL_PER_MONTH[b.frequency] ?? 0 }));
    // O factură și o regulă cu același nume sunt aceeași recurență: rândul din Facturi rămâne cel care se vede.
    const taken = new Set(bills.map(b => normName(b.name)));
    const rules = (data.rules || []).map(r => ({
      key: 'rule:' + r.id, ruleId: r.id, billId: '', name: r.name || '',
      date: r.status === 'active' ? (pendingItems().filter(i => i.ruleId === r.id).map(i => i.date).sort()[0] || nextOcc(r) || '') : '',
      amount: r.amount, currency: r.currency, type: r.type, category: r.category || '',
      account: r.account, toAccount: r.toAccount || '', every: every(r), periods: rulePerMonth(r),
      method: ruleMethodKind(r.id, r.type), status: r.status
    })).filter(r => !taken.has(normName(r.name)));
    return [...bills, ...rules];
  }
  // Totalul pe lună, în euro, aproximativ. Investițiile, transferurile și împrumuturile mută bani între conturi:
  // se numără separat, niciodată la cheltuieli.
  function monthlyTotals(entries) {
    let out = 0, moved = 0, nOut = 0, nMoved = 0, unknown = 0; const used = new Set();
    entries.forEach(e => {
      const a = Number(e.amount) || 0;
      if (!(a > 0)) { unknown++; return; }
      if (!(e.periods > 0)) return;
      const cur = String(e.currency || 'EUR').toUpperCase();
      if (e.type === 'venit') return;
      const v = a * e.periods * eurRate(cur);
      if (cur !== 'EUR') used.add(cur);
      if (e.type === 'investitie' || e.type === 'transfer' || e.type === 'imprumut') { moved += v; nMoved++; }
      else { out += v; nOut++; }
    });
    return { out, moved, nOut, nMoved, unknown, used: [...used] };
  }
  function recRow(e) {
    const hasCat = Boolean(catEntity(e.category));
    const acc = e.account ? accountName(e.account) + (e.toAccount ? ' → ' + accountName(e.toAccount) : '') : (e.toAccount ? '→ ' + accountName(e.toAccount) : '');
    const meta = [hasCat ? (typeLabel[e.type] || e.type || '') : '', acc, e.every].filter(Boolean).join(' · ');
    const amount = Number(e.amount) > 0 ? esc(money(e.amount, e.currency)) : '<span class="mb-unk">sumă de confirmat</span>';
    const opener = e.billId ? `data-mb-open="${esc(e.billId)}"` : `data-rr-open="${esc(e.ruleId)}"`;
    const badge = e.billId ? '' : e.status === 'active' ? '' : `<span class="badge">${e.status === 'paused' ? 'În pauză' : esc(e.status)}</span>`;
    return `<li class="rec-row"${e.billId ? ` data-mb-entry="${esc(e.billId)}"` : ''}>` +
      `<div class="rec-top"><button type="button" class="rec-name" ${opener}>${esc(e.name)}</button><span class="rec-amt">${amount}</span></div>` +
      `<div class="rec-mid">${methodChip(e.method)}${catChip(e.category, e.type)}${badge}</div>` +
      (meta ? `<div class="rec-meta">${esc(meta)}</div>` : '') + `</li>`;
  }
  function allList() {
    const entries = allEntries();
    if (!entries.length) return '<section class="card"><h2 class="card-title">Nicio recurență adăugată</h2><p>Adaugă o recurență ca să primești carduri de verificat la scadență.</p></section>';
    const t = monthlyTotals(entries);
    const cmp = (a, b) => (a.date || '9999').localeCompare(b.date || '9999') || a.name.localeCompare(b.name, 'ro');
    const dated = entries.filter(e => e.date).sort(cmp);
    const undated = entries.filter(e => !e.date).sort(cmp);
    const groups = [];
    dated.forEach(e => { let g = groups[groups.length - 1]; if (!g || g.date !== e.date) groups.push(g = { date: e.date, items: [] }); g.items.push(e); });
    const head = (label, n) => `<h3 class="rec-day">${esc(label)} <span class="mb-count">${n}</span></h3>`;
    const groupsHtml = groups.map(g => head((g.date === data.today ? 'Azi · ' : '') + fmtDate(g.date), g.items.length) + `<ul class="rec-list">${g.items.map(recRow).join('')}</ul>`).join('');
    const undatedHtml = undated.length ? head('În pauză / fără scadență', undated.length) + `<ul class="rec-list">${undated.map(recRow).join('')}</ul>` : '';
    const rateTxt = t.used.length ? 'Curs ' + t.used.map(c => `1 € = ${(1 / eurRate(c)).toLocaleString('ro-RO', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${c}`).join(', ') + ' (Valute & Cursuri).' : '';
    const total = `<div class="rr-total">` +
      `<div class="rr-total-row"><span>Iese din conturi</span><strong>≈ ${esc(money(t.out, 'EUR'))}</strong><em>pe lună</em></div>` +
      `<div class="rr-total-row"><span>Se mută între conturi</span><strong>≈ ${esc(money(t.moved, 'EUR'))}</strong><em>pe lună</em></div>` +
      `<p class="card-sub">Aproximare pe lună: sumele săptămânale și cele anuale sunt împărțite pe lună. Investițiile și transferurile mută bani între conturi, nu sunt cheltuieli.${t.unknown ? ` ${t.unknown} ${t.unknown === 1 ? 'recurență fără sumă nu intră' : 'recurențe fără sumă nu intră'} în total.` : ''}${rateTxt ? ' ' + rateTxt : ''}</p>` +
      `</div>`;
    return `<section class="card"><div class="card-header"><div><h2 class="card-title">Toate recurențele <span class="mb-count">${entries.length}</span></h2><div class="card-sub">Facturi, investiții, transferuri și venituri, fiecare o singură dată, după următoarea scadență. Facturile manuale rămân în Google Tasks. Înregistrarea în evidență nu confirmă plata sau debitarea bancară.</div></div></div>` +
      (groupsHtml || '<p class="card-sub">Nicio scadență viitoare.</p>') + undatedHtml + total + `</section>`;
  }
  function detail(r) {
    return `<section class="card"><div class="rr-rule-head"><h2 class="card-title">${esc(r.name)}</h2><button class="btn btn-secondary" id="rr-back">Înapoi</button></div><div class="rr-facts"><div><span>Sumă sugerată</span><strong>${esc(money(r.amount,r.currency))}</strong></div><div><span>Tip</span><strong>${esc(typeLabel[r.type]||r.type)}</strong></div><div><span>Cont</span><strong>${esc(accountName(r.account))}${r.type==='transfer'?' → '+esc(accountName(r.toAccount)):''}</strong></div><div><span>Repetare</span><strong>${esc(every(r))}</strong></div><div><span>Următoarea</span><strong>${esc(fmtDate(nextOcc(r)))}</strong></div></div>${r.note?`<p style="white-space:pre-wrap">${esc(r.note)}</p>`:''}${r.readinessError?`<p class="card-sub">${esc(r.readinessError)}</p>`:''}<div class="btn-row">${r.status==='active'?`<button class="btn btn-primary" data-rr-early="${esc(r.id)}" ${busy?'disabled':''}>Introdu acum</button>`:''}<button class="btn btn-secondary" data-rr-edit="${esc(r.id)}">Modifică</button><button class="btn btn-secondary" id="rr-toggle" ${busy?'disabled':''}>${busy?'Se salvează…':(r.status==='active'?'Pune în pauză':'Reia')}</button><button class="btn btn-danger" id="rr-delete" ${busy?'disabled':''}>🗑️ Șterge recurența</button></div>${busy?'<p class="card-sub" role="status">Se salvează… aștept confirmarea serverului.</p>':''}</section>`;
  }
  function form(r) {
    r=r||{id:'rule-'+crypto.randomUUID(),name:'',note:'',mode:'review',status:'active',startDate:data.today,interval:1,unit:'month',type:'cheltuiala',amount:'',currency:context().settings?.baseCurrency||'EUR',category:'',account:'',toAccount:''};
    draft=r;
    const acc=accounts(), o=(key)=>'<option value="">Alege contul</option>'+acc.map(a=>`<option value="${esc(a.id)}" ${r[key]===a.id?'selected':''}>${esc(a.name)} (${esc(a.currency)})</option>`).join('');
    const cats=(context().categories||[]).filter(c=>c.active!==false&&(c.type||c.kind||'cheltuiala')===(r.type==='venit'?'venit':'cheltuiala'));
    const sel=(id,opts,val)=>`<select class="input" id="rr-${id}">${opts.map(([v,l])=>`<option value="${esc(v)}" ${v===val?'selected':''}>${esc(l)}</option>`).join('')}</select>`;
    return `<section class="card"><div class="rr-rule-head"><h2 class="card-title">${rule()?'Modifică recurența':'Recurență nouă'}</h2><button class="btn btn-secondary" id="rr-cancel">Renunță</button></div><form id="rr-form" class="form-grid rr-editor-grid" data-rule-id="${esc(r.id)}">`+
      `<div class="field"><label>Nume</label><input class="input" id="rr-name" maxlength="100" required value="${esc(r.name)}"></div>`+
      `<div class="field"><label>Tip</label>${sel('type',[['cheltuiala','Cheltuială'],['venit','Venit'],['transfer','Transfer'],['investitie','Investiție']],r.type)}</div>`+
      `<div class="field"><label>Sumă sugerată</label><input class="input" id="rr-amount" inputmode="decimal" required value="${esc(r.amount)}"></div>`+
      `<div class="field"><label>Monedă</label><input class="input" id="rr-currency" maxlength="3" required value="${esc(r.currency)}"></div>`+
      `<div class="field"><label>Cont</label><select class="input" id="rr-account">${o('account')}</select></div>`+
      `<div class="field" id="rr-target-field" ${r.type==='transfer'||r.type==='investitie'?'':'hidden'}><label>Cont destinație</label><select class="input" id="rr-toaccount">${o('toAccount')}</select></div>`+
      `<div class="field" id="rr-cat-field" ${r.type==='transfer'||r.type==='investitie'?'hidden':''}><label>Categorie</label><select class="input" id="rr-category"><option value="">Alege categoria</option>${cats.map(c=>`<option value="${esc(c.id)}" ${r.category===c.id?'selected':''}>${esc((c.emoji||'')+' '+c.name)}</option>`).join('')}</select></div>`+
      `<div class="field"><label>Prima scadență</label><input class="input" type="date" id="rr-start" required value="${esc(r.startDate)}"></div>`+
      `<div class="field"><label>Se repetă la</label><input class="input" type="number" min="1" max="120" id="rr-interval" value="${esc(r.interval)}">${sel('unit',[['day','zile'],['week','săptămâni'],['month','luni'],['year','ani']],r.unit)}</div>`+
      `<div class="field"><label>Ultima scadență (opțional)</label><input class="input" type="date" id="rr-end" value="${esc(r.endDate||'')}"></div>`+
      `<div class="field"><label>Notiță (se păstrează exact)</label><textarea class="input" id="rr-note" rows="3">${esc(r.note)}</textarea></div>`+
      `<div class="btn-row"><button class="btn btn-primary" type="submit" ${busy||saving?'disabled':''}>${saving?'Se salvează…':'Salvează'}</button></div></form></section>`;
  }
  function render() {
    syncOwner();
    if(!connected()) return header()+'<section class="card"><p>Recurențele sunt disponibile după conectarea la datele tale. În modul demo nu pornește nimic.</p><button class="btn btn-primary" data-view="settings">Deschide setările</button></section>';
    const errorHtml=error?`<p class="rr-error card" role="alert">${esc(error)}</p>`:'';
    if(!data) return header()+errorHtml+`<section class="card"><p>${busy?'Se citesc scadențele…':'Reîncarcă pentru a vedea scadențele.'}</p></section>`;
    if(early) return header()+errorHtml+earlyView();
    if(editing) return header()+errorHtml+form(draft||rule());
    if(selected&&rule()) return header()+errorHtml+detail(rule());
    const items=pendingItems().slice().sort((a,b)=>a.date.localeCompare(b.date)||a.name.localeCompare(b.name,'ro'));
    pendingCount=items.length;
    const st = reviewMatch();
    const agenda = renderDatedAgenda(items.map(i => ({date:i.date,name:i.name||'',html:reviewCard(i, st.get(i.key))})), { rules: data.rules || [] });
    // Recurențele închise de o plată existentă rămân vizibile, cu trimitere la rând: nu dispar în tăcere.
    const closedReview=(data.review||[]).filter(i=>!done.has(i.key)&&(st.get(i.key)||{}).status==='recorded');
    const closedHtml=closedReview.length?`<details class="mb-more" data-rr-closed="1"><summary>Recurențe închise pentru că plata e deja în registru (${closedReview.length})</summary><p class="card-sub">Cardul nu mai cere nimic; recurența rămâne activă, cu aceeași scadență.</p><div class="rr-list">${closedReview.map(i=>closedCard(i,st.get(i.key))).join('')}</div></details>`:'';
    return header()+errorHtml+agenda+closedHtml+allList()+pushSection();
  }

  async function post(key) {
    const i=findItem(key); if(!i){ notify('Scadența asta nu mai e în listă. Apasă Reîncarcă și încearcă din nou.',6000); return; } const d=drafts[key]||(drafts[key]={amount:i.amount,account:accObj(i.account)?accObj(i.account).id:'',toAccount:accObj(i.toAccount)?i.toAccount:'',toAmount:i.toAmount===''||i.toAmount==null?'':i.toAmount,date:i.entryDate||i.date});
    const amount=Number(String(d.amount).replace(',','.')), acc=accObj(d.account);
    const err=!(amount>0)?'Suma trebuie să fie mai mare decât 0.':!acc?'Alege contul.':((i.type==='transfer'||i.type==='investitie')&&(!d.toAccount||d.toAccount===d.account))?'Alege un cont destinație diferit.':!/^\d{4}-\d\d-\d\d$/.test(d.date)?'Alege data.':'';
    if(err){cardErrors[key]=err;refresh();return;}
    delete cardErrors[key]; busy=true; refresh();
    try {
      const session=sessions[key]||(sessions[key]=createTransactionSaveSession(store,{requestId:i.id}));
      const payload={id:i.id,date:d.date,type:i.type,amount,currency:acc.currency,account:d.account,category:i.category,description:i.name,merchant:i.merchant,method:i.method||'Transfer bancar',source:i.source,bill:i.ruleId};
      if(i.type==='transfer'||i.type==='investitie'){const dst=accObj(d.toAccount),raw=String(d.toAmount==null?'':d.toAmount).replace(',','.').trim();let ta=raw===''?null:Number(raw);if(ta!==null&&!(ta>0)){cardErrors[key]='Suma primită trebuie să fie mai mare decât 0.';busy=false;refresh();return;}if(ta===null){if(dst&&dst.currency===acc.currency)ta=amount;else{cardErrors[key]='Completează suma primită'+(dst?' în '+dst.currency:'')+', așa cum apare în extras. Nu estimăm cursul.';busy=false;refresh();return;}}payload.toAccount=d.toAccount;payload.toAmount=ta;}
      const res=await session.save(payload);
      if(res.status==='rejected'||res.status==='unconfirmed'){cardErrors[key]=res.message;}
      else{done.add(key);delete sessions[key];if(i.state==='early'){early=null;selected='';delete drafts[key];}notify(res.status==='confirmed'?'Înregistrat.':'Salvat. Se trimite în fundal.',3200);}
    } catch(e){cardErrors[key]=e.message;notify('Nu s-a înregistrat: '+e.message,8000);}
    finally{busy=false;pendingCount=pendingItems().length;refresh();if(i.state==='early'&&!early)load();}
  }
  // Card drafts are filled once from the item and would otherwise keep showing the old amount after the rule changes.
  function clearRuleDrafts(ruleId) {
    const keys=new Set((data?.review||[]).filter(i=>i.ruleId===ruleId).map(i=>i.key));
    if(early&&early.ruleId===ruleId&&early.item) keys.add(early.item.key);
    keys.forEach(k=>{delete drafts[k];delete cardErrors[k];});
  }
  // Save feedback rule (same as the entry form): the editor closes at once, the save continues in background,
  // a visible "Se salvează…" state stays on screen and a confirmation follows. On failure the editor reopens with the draft.
  async function saveRule(next,expectedRevision) {
    if(saving)return;
    saving=true;error='';editing=false;selected=next.id;draft=null;refresh();
    notify('Se salvează recurența…',2500);
    try{
      setData((await request(saveRecurrence,next,expectedRevision)).recurrenceState);
      clearRuleDrafts(next.id);
      notify('Recurența a fost salvată.');
    }catch(e2){
      if(!e2.stale){error=e2.message;draft=next;editing=true;notify('Recurența nu s-a salvat: '+e2.message,6000);}
    }finally{saving=false;refresh();}
  }
  async function subscribe(on) {
    const reg=await navigator.serviceWorker.ready;
    if(!on){const s=await reg.pushManager.getSubscription();if(s){await request(removePushSubscription,s.endpoint);await s.unsubscribe();}setData((await request(readRecurrences)).recurrenceState);return;}
    const perm=await Notification.requestPermission(); if(perm!=='granted')throw new Error('Permisiunea pentru notificări nu a fost acordată.');
    const s=(await reg.pushManager.getSubscription())||await reg.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:urlKey(data.push.vapidPublicKey)});
    await request(savePushSubscription,s.endpoint);
    setData((await request(readRecurrences)).recurrenceState); notify('Notificările sunt active pe acest telefon.',4000);
  }
  function bind(root) {
    const on=(sel,fn)=>{const e=root.querySelector(sel);if(e)e.onclick=fn;};
    on('#rr-refresh',load);on('#rr-new',()=>{error='';selected='';draft=null;editing=true;refresh();});
    on('#rr-early-cancel',()=>{early=null;error='';refresh();});
    root.querySelectorAll('[data-rr-early]').forEach(b=>b.onclick=()=>{const r=data.rules.find(x=>x.id===b.dataset.rrEarly);if(r)startEarly(r);});
    const eo=root.querySelector('#rr-early-occ');if(eo)eo.onchange=()=>{early.occ=eo.value;const r=data.rules.find(x=>x.id===early.ruleId);early.item=earlyItem(r,early.occ);refresh();};
    on('#rr-back',()=>{error='';selected='';refresh();});
    on('#rr-push-on',()=>perform(()=>subscribe(true)));on('#rr-push-off',()=>perform(()=>subscribe(false)));
    const cancel=()=>{error='';editing=false;draft=null;refresh();};on('#rr-cancel',cancel);
    root.querySelectorAll('[data-rr-open]').forEach(b=>b.onclick=()=>{error='';selected=b.dataset.rrOpen;editing=false;refresh();});
    root.querySelectorAll('[data-rr-edit]').forEach(b=>b.onclick=()=>{error='';selected=b.dataset.rrEdit;draft={...rule()};editing=true;refresh();});
    root.querySelectorAll('[data-rr-post]').forEach(b=>b.onclick=()=>post(b.dataset.rrPost));
    root.querySelectorAll('[data-rr-skip]').forEach(b=>b.onclick=()=>{const i=findItem(b.dataset.rrSkip);if(!i){notify('Scadența asta nu mai e în listă. Apasă Reîncarcă și încearcă din nou.',6000);return;}if(!confirm(`Omiți scadența ${fmtDate(i.date)} pentru ${i.name}? Nu se înregistrează nimic.`))return;perform(async()=>{setData((await request(skipRecurrenceOccurrence,i.ruleId,i.date)).recurrenceState);notify('Scadența a fost omisă. Recurența rămâne activă.',4000);});});
    root.querySelectorAll('[data-rr-same]').forEach(b=>b.onclick=()=>{const i=findItem(b.dataset.rrSame);if(!i)return;const st=reviewMatch().get(i.key)||{};const row=st.candidate&&st.candidate.row;if(!confirm(`Plata din ${row?fmtDate(row.date):'registru'} e aceeași cu scadența din ${fmtDate(i.date)}? Scadența se închide fără să se înregistreze nimic nou.`))return;perform(async()=>{setData((await request(skipRecurrenceOccurrence,i.ruleId,i.date)).recurrenceState);notify('Scadența a fost închisă. Plata era deja în registru.',4000);});});
    root.querySelectorAll('[data-f]').forEach(el=>{const h=()=>{const d=drafts[el.dataset.k];if(!d)return;d[el.dataset.f]=el.value;if(el.dataset.f==='account'){const c=root.querySelector(`[data-cur="${CSS.escape(el.dataset.k)}"]`);if(c)c.textContent=accObj(el.value)?.currency||'';}if(el.dataset.f==='amount'){const v=root.querySelector(`[data-vs-last="${CSS.escape(el.dataset.k)}"]`);const it=findItem(el.dataset.k);if(v&&it)v.textContent=vsLastText(it,el.value);}};el.oninput=h;el.onchange=h;});
    on('#rr-toggle',()=>perform(async()=>{const r=rule();setData((await request(saveRecurrence,{...r,status:r.status==='active'?'paused':'active'},r.revision)).recurrenceState);}));
    on('#rr-delete',()=>{const r=rule();if(!r)return;if(!confirm(`Ștergi definitiv recurența „${r.name}”? Scadențele viitoare dispar. Ce e deja înregistrat rămâne în registru.`))return;perform(async()=>{setData((await request(deleteRecurrence,r.id,r.revision)).recurrenceState);selected='';notify('Recurența a fost ștearsă. Înregistrările din registru au rămas.',5000);});});
    const f=root.querySelector('#rr-form');if(!f)return;
    const q=id=>root.querySelector('#rr-'+id);
    const collect=()=>{const old=rule()||{};return {...old,id:f.dataset.ruleId,name:q('name').value,note:q('note').value,mode:'review',status:old.status||'active',type:q('type').value,amount:q('amount').value,currency:q('currency').value.toUpperCase(),account:q('account').value,toAccount:q('toaccount')?q('toaccount').value:'',category:q('category')?q('category').value:'',startDate:q('start').value,endDate:q('end').value,interval:Number(q('interval').value)||1,unit:q('unit').value};};
    q('type').onchange=()=>{draft=collect();refresh();};
    f.onsubmit=e=>{e.preventDefault();const old=rule()||{};
      const next={...old,id:f.dataset.ruleId,name:q('name').value,note:q('note').value,mode:'review',status:old.status||'active',type:q('type').value,amount:Number(String(q('amount').value).replace(',','.')),currency:q('currency').value.toUpperCase(),account:q('account').value,toAccount:q('toaccount')?q('toaccount').value:'',category:q('category')?q('category').value:'',startDate:q('start').value,endDate:q('end').value,interval:Number(q('interval').value)||1,unit:q('unit').value,confirmFixed:false};
      draft=next;saveRule(next,old.revision);};
  }
  return {render,bind,load};
}
