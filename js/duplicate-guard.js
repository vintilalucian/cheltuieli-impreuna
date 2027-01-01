// Detectarea transferurilor duplicate între cele două tab-uri ("Cheltuieli Vintila" și "Cheltuieli Roxana").
// Un transfer cu aceeași sumă, între aceleași două conturi, la câteva zile distanță, e candidat de duplicat:
// se semnalează înainte de scriere, în aplicație, și separat în audit pe server.
import { normalizeTx, round2 } from "./ledger.js";

export const DUPLICATE_WINDOW_DAYS = 3;

function dayValue(date) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(date || "").trim());
  if (!m) return null;
  return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) / 86400000;
}

function sameAccounts(a, b) {
  if (!a.account || !a.toAccount || !b.account || !b.toAccount) return false;
  return (a.account === b.account && a.toAccount === b.toAccount) ||
    (a.account === b.toAccount && a.toAccount === b.account);
}

/**
 * Întoarce rândurile existente care ar putea fi același transfer cu `tx`.
 * `transactions` trebuie să conțină rândurile din ambele tab-uri.
 */
export function findDuplicateCandidates(tx, transactions, options = {}) {
  const days = Number.isFinite(options.days) ? options.days : DUPLICATE_WINDOW_DAYS;
  const row = normalizeTx(tx);
  if (!row || row.type !== "transfer") return [];
  const amount = round2(row.amount);
  if (!Number.isFinite(amount) || amount <= 0) return [];
  const currency = String(row.currency || "").toUpperCase();
  const day = dayValue(row.date);
  const excludeId = String(options.excludeId || "").trim();
  const found = [];

  for (const raw of (transactions || [])) {
    const other = normalizeTx(raw);
    if (!other || other.type !== "transfer") continue;
    if (row.id && String(other.id) === String(row.id)) continue;
    if (excludeId && String(other.id) === excludeId) continue;
    if (round2(other.amount) !== amount) continue;
    if (String(other.currency || "").toUpperCase() !== currency) continue;
    if (!sameAccounts(row, other)) continue;
    const otherDay = dayValue(other.date);
    const dayDiff = (day !== null && otherDay !== null) ? otherDay - day : null;
    if (dayDiff !== null && Math.abs(dayDiff) > days) continue;
    found.push({
      id: String(other.id || ""),
      date: String(other.date || ""),
      amount: round2(other.amount),
      currency: other.currency,
      account: other.account,
      toAccount: other.toAccount,
      owner: String(other.owner || other.payer || ""),
      description: String(other.description || ""),
      source: String(other.source || ""),
      dayDiff
    });
  }

  found.sort((a, b) => Math.abs(a.dayDiff ?? 0) - Math.abs(b.dayDiff ?? 0));
  return found;
}

export function duplicateKey(candidates) {
  return (candidates || []).map((c) => String(c.id || "")).filter(Boolean).sort().join("|");
}

function fmtAmount(value, currency) {
  const n = round2(value);
  const text = Number.isInteger(n) ? String(n) : n.toFixed(2).replace(".", ",");
  return `${text} ${currency || ""}`.trim();
}

export function duplicateWarningText(candidates, names = {}) {
  const list = candidates || [];
  if (!list.length) return "";
  const accName = (id) => names[id] || id || "?";
  const parts = list.slice(0, 3).map((c) => {
    const dist = c.dayDiff === 0 ? "aceeași zi" : (Math.abs(c.dayDiff) === 1 ? "o zi diferență" : `${Math.abs(c.dayDiff)} zile diferență`);
    return `${fmtAmount(c.amount, c.currency)} ${accName(c.account)} → ${accName(c.toAccount)}, ${c.date} (${dist})`;
  });
  const more = list.length > 3 ? ` și încă ${list.length - 3}` : "";
  return `Posibil duplicat: există deja ${parts.join("; ")}${more}. Verifică înainte de salvare — dacă e același transfer, șterge rândul nou, nu îl adăuga.`;
}

export function describeDuplicate(candidate, names = {}) {
  const accName = (id) => names[id] || id || "?";
  return `${fmtAmount(candidate.amount, candidate.currency)} ${accName(candidate.account)} → ${accName(candidate.toAccount)} pe ${candidate.date}`;
}
