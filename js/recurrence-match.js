// Potrivirea dintre o scadență (factură din fila privată „Facturi" sau recurență) și registru.
// Doar citește: nu creează, nu modifică și nu șterge nicio tranzacție. Decide numai dacă scadența
// există deja în registru și care rând îi corespunde, ca să nu ceară a doua oară o plată făcută.
//
// Reguli:
//  - rândul scris chiar de scadență (același id sau aceeași sursă) câștigă mereu;
//  - altfel se potrivește pe sumă egală + monedă + cont (sursă sau destinație) + fereastră de date;
//  - sumă egală găsită o singură dată -> închisă ca înregistrată, cu trimitere la rând;
//  - mai multe rânduri cu suma egală -> rămâne de ales, nu se ghicește;
//  - sumă diferită -> rămâne de confirmat, cu diferența arătată;
//  - fără sumă cunoscută (0 sau 1 = placeholder) nu se potrivește nimic: cardul se închide doar
//    cu butonul „Verificat", fiindcă nu are ce să confirme.

export const WINDOW_BEFORE = 3; // zile înainte de scadență
export const WINDOW_AFTER = 10; // zile după scadență
const DAY = 86400000;

export const num = (v) => {
  if (v === "" || v === null || v === undefined) return null;
  const n = Number(String(v).replace(",", "."));
  return Number.isFinite(n) ? n : null;
};

export const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

export const dayNum = (d) =>
  /^\d{4}-\d{2}-\d{2}$/.test(String(d || "")) ? Math.round(Date.parse(d + "T12:00:00Z") / DAY) : null;

export const occurrenceKey = (o) => o.key || o.source || o.id || `${o.name || ""}@${o.date || ""}`;

// Suma cunoscută a scadenței. 0 și 1 sunt placeholder-e din migrare („sumă de confirmat").
export const knownAmount = (o) => {
  const a = num(o.amount);
  return a !== null && a > 1 ? a : null;
};

const cur = (v) => String(v || "").toUpperCase();

function currencyFits(o, r) {
  const a = cur(o.currency);
  const b = cur(r.currency);
  return !a || !b || a === b;
}

function accountFits(o, r) {
  if (!o.account) return true;
  return r.account === o.account || r.toAccount === o.account;
}

// Tipul trebuie să coincidă: un transfer sau o investiție nu se împerechează cu o cumpărătură,
// chiar dacă suma și contul se potrivesc (ex. transferul XTB de 100 EUR vs o comandă Amazon de 96,72 EUR
// din același cont Revolut, în aceeași săptămână). Transfer și investiție sunt amândouă mișcări între conturi.
const TRANSFER_LIKE = new Set(["transfer", "investitie"]);
const kind = (v) => String(v || "").trim().toLowerCase();

export function typeFits(o, r) {
  const a = kind(o.type);
  const b = kind(r.type);
  if (!a || !b) return true;
  if (a === b) return true;
  return TRANSFER_LIKE.has(a) && TRANSFER_LIKE.has(b);
}

// Categoria, când există de ambele părți, trebuie să fie aceeași („cadouri" nu explică o investiție).
export function categoryFits(o, r) {
  const a = kind(o.category);
  const b = kind(r.category);
  if (!a || !b) return true;
  return a === b;
}

// Pentru un transfer cu destinație cunoscută, rândul trebuie să meargă în același cont destinație.
export function destinationFits(o, r) {
  if (!TRANSFER_LIKE.has(kind(o.type))) return true;
  if (!o.toAccount) return true;
  return Boolean(r.toAccount) && r.toAccount === o.toAccount;
}

function windowFits(o, r, before, after) {
  const a = dayNum(o.date);
  const b = dayNum(r.date);
  if (a === null || b === null) return false;
  const d = b - a;
  return d >= -before && d <= after;
}

// Registrul vizibil local: intrările salvate plus cele încă în coada de trimitere.
export function ledgerRows(state) {
  const rows = (state.expenses || []).map((r) => ({ ...r }));
  (state.pendingQueue || []).forEach((op) => {
    const o = op.op || op;
    const tx = o.expense || o.transfer;
    if (tx && !rows.some((r) => r.id === tx.id)) rows.push({ ...tx, pendingSync: true });
  });
  return rows;
}

export function findExactRow(o, rows) {
  return rows.find((r) => (o.id && r.id === o.id) || (o.source && r.source === o.source)) || null;
}

/**
 * Potrivește toate scadențele deodată, ca un rând să nu poată închide două carduri.
 * Întoarce Map<cheie, {status, how, row, diff, dayDiff, candidate, candidates, at}>.
 * status: recorded | ambiguous | mismatch | open
 */
export function matchOccurrences(occurrences, state, { before = WINDOW_BEFORE, after = WINDOW_AFTER } = {}) {
  const rows = ledgerRows(state);
  const result = new Map();
  const rest = [];

  // 1. Rândul scris chiar de scadență.
  for (const o of occurrences) {
    const key = occurrenceKey(o);
    const row = findExactRow(o, rows);
    if (row) {
      result.set(key, { status: "recorded", how: "exact", row, diff: 0, dayDiff: dayNum(row.date) - dayNum(o.date) });
    } else {
      rest.push(o);
    }
  }

  // 2. Potrivire pe sumă + monedă + cont + fereastră de date.
  const candidates = new Map();
  const claims = new Map(); // rowId -> cheile scadențelor care au aceeași sumă pe rândul acela
  for (const o of rest) {
    const key = occurrenceKey(o);
    const amount = knownAmount(o);
    const list = [];
    if (amount !== null) {
      for (const r of rows) {
        if (!typeFits(o, r) || !categoryFits(o, r) || !destinationFits(o, r)) continue;
        if (!currencyFits(o, r) || !accountFits(o, r) || !windowFits(o, r, before, after)) continue;
        const ra = num(r.amount);
        if (ra === null || ra <= 0) continue;
        const diff = round2(ra - amount);
        if (Math.abs(diff) < 0.011) {
          if (!claims.has(r.id)) claims.set(r.id, new Set());
          claims.get(r.id).add(key);
        }
        list.push({ row: r, diff, dayDiff: dayNum(r.date) - dayNum(o.date) });
      }
    }
    candidates.set(key, list);
  }

  for (const o of rest) {
    const key = occurrenceKey(o);
    const list = candidates.get(key) || [];
    const exact = list
      .filter((c) => Math.abs(c.diff) < 0.011)
      .sort((x, y) => Math.abs(x.dayDiff) - Math.abs(y.dayDiff));

    if (exact.length === 1) {
      const c = exact[0];
      const rivals = claims.get(c.row.id) || new Set();
      if (rivals.size > 1) {
        result.set(key, { status: "ambiguous", candidates: exact, reason: "shared" });
      } else {
        result.set(key, { status: "recorded", how: "match", row: c.row, diff: 0, dayDiff: c.dayDiff });
      }
      continue;
    }
    if (exact.length > 1) {
      result.set(key, { status: "ambiguous", candidates: exact });
      continue;
    }
    // Un indiciu de sumă diferită se arată doar când poate fi chiar plata scadenței: aceeași zi
    // (maxim 3 zile diferență) și o sumă apropiată. Altfel cardul rămâne pur și simplu deschis,
    // fără zgomot: un rând de 25 RON nu explică o factură de 59 RON.
    const amount = knownAmount(o);
    const near = list
      .filter((c) => Math.abs(c.dayDiff) <= 3 && Math.abs(c.diff) <= Math.max(2, amount * 0.15))
      .sort((x, y) => Math.abs(x.diff) - Math.abs(y.diff) || Math.abs(x.dayDiff) - Math.abs(y.dayDiff))[0];
    result.set(key, near ? { status: "mismatch", candidate: near } : { status: "open" });
  }

  return result;
}

export const isClosed = (status) => status === "recorded";

// Rândurile scrise chiar de o recurență (aceeași regulă), cele mai recente primele.
// Se folosesc doar pentru informarea „cu X mai puțin decât ultima dată", nu pentru potrivire.
export function occurrenceRowsFor(ruleId, rows) {
  const id = String(ruleId || "").trim();
  if (!id) return [];
  return (rows || [])
    .filter((r) => {
      const src = String(r.source || "");
      return (
        String(r.bill || "") === id ||
        src.startsWith(`review-v1:${id}@`) ||
        src.startsWith(`bill-review-v1:${id}@`) ||
        src.startsWith(`review:${id}@`)
      );
    })
    .sort((a, b) => (dayNum(b.date) || 0) - (dayNum(a.date) || 0));
}

// Ultima scadență înregistrată strict înainte de data scadenței curente (fără rândul scadenței curente).
export function previousOccurrence(ruleId, rows, current) {
  const curDay = current ? dayNum(current.date) : null;
  const curId = current ? current.id : "";
  return (
    occurrenceRowsFor(ruleId, rows).find((r) => {
      if (curId && r.id === curId) return false;
      const d = dayNum(r.date);
      if (d === null) return false;
      if (curDay !== null && d >= curDay) return false;
      const a = num(r.amount);
      return a !== null && a > 1;
    }) || null
  );
}
