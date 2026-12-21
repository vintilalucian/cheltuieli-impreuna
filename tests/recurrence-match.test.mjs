import assert from "node:assert/strict";
import { matchOccurrences, previousOccurrence } from "./recurrence-match.mjs";

// Date reale din foaia „Cheltuieli Împreună" (21 dec 2026) + cazuri sintetice pentru granițe.
const xtb = {
  key: "review-v1:xtb-saptamanal@2026-12-21",
  id: "review_xtb-saptamanal_2026-12-21",
  ruleId: "xtb-saptamanal",
  date: "2026-12-21",
  type: "investitie",
  amount: 100,
  currency: "EUR",
  account: "cont-luci-revolut-c3ca",
  toAccount: "cont-xtb-1189",
  category: "",
};

const amazon = {
  id: "vasile-amazon-96.72-2026-12-19-1121",
  date: "2026-12-19",
  type: "cheltuiala",
  amount: 96.72,
  currency: "EUR",
  category: "cadouri",
  merchant: "Amazon",
  description: "Amazon.com.be, comanda 402-9732444-7049135 — ramă foto Kodak RWF-108V",
  account: "cont-luci-revolut-c3ca",
  source: "agent-v1:vasile:20261219-amazon-9672-revolut",
};

const xtbPrev = {
  id: "review_xtb-saptamanal_2026-12-14",
  date: "2026-12-14",
  type: "investitie",
  amount: 100,
  currency: "EUR",
  account: "cont-luci-revolut-c3ca",
  toAccount: "cont-xtb-1189",
  bill: "xtb-saptamanal",
  source: "review-v1:xtb-saptamanal@2026-12-14",
};

const state = (expenses) => ({ expenses, pendingQueue: [] });
const st = (occ, rows) => matchOccurrences([occ], state(rows)).get(occ.key);

// 1. Cazul real de azi: comanda Amazon nu mai e luată drept transferul XTB.
assert.equal(st(xtb, [amazon, xtbPrev]).status, "open", "Amazon nu trebuie să se potrivească pe XTB");

// 2. Aceeași sumă apropiată, dar investiție reală către XTB -> se arată ca potrivire posibilă, cu diferența.
const nearReal = { ...amazon, id: "tx-near-xtb", type: "investitie", category: "", toAccount: "cont-xtb-1189", amount: 96.72 };
const s2 = st(xtb, [nearReal, xtbPrev]);
assert.equal(s2.status, "mismatch");
assert.equal(s2.candidate.diff, -3.28);
assert.equal(s2.candidate.row.id, "tx-near-xtb");

// 3. Rândul exact (100 EUR investiție, aceeași zi) închide cardul.
const exact = { ...xtbPrev, id: "tx-exact-xtb", date: "2026-12-21", amount: 100, source: "manual" };
assert.equal(st(xtb, [exact]).status, "recorded");

// 4. Categorie diferită la o cheltuială: nu se închide singură.
const billRec = { key: "k-bill", id: "review_bill_2026-12-21", ruleId: "bill", date: "2026-12-21", type: "cheltuiala", amount: 60, currency: "EUR", account: "cont-kbc-luci-0fa0", category: "utilitati" };
const shop = { id: "tx-shop", date: "2026-12-21", type: "cheltuiala", amount: 60, currency: "EUR", category: "alimente", account: "cont-kbc-luci-0fa0" };
assert.equal(st(billRec, [shop]).status, "open", "categorie diferită nu închide");

// 5. Aceeași categorie, sumă egală -> se închide.
const billPay = { ...shop, id: "tx-bill-pay", category: "utilitati" };
assert.equal(st(billRec, [billPay]).status, "recorded");

// 6. Transfer către alt cont destinație: nu se potrivește.
const otherDest = { ...exact, id: "tx-other", toAccount: "cont-xtb-copii-7568" };
assert.equal(st(xtb, [otherDest]).status, "open", "alt cont destinație nu e transferul XTB");

// 7. Regresie: recurență fără tip/categorie (date vechi) încă se potrivește pe sumă + cont + dată.
const legacy = { key: "k-legacy", id: "review_legacy_2026-12-21", ruleId: "legacy", date: "2026-12-21", amount: 25, currency: "EUR", account: "cont-luci-revolut-c3ca" };
const legacyRow = { id: "tx-legacy", date: "2026-12-20", amount: 25, currency: "EUR", account: "cont-luci-revolut-c3ca", type: "cheltuiala" };
assert.equal(st(legacy, [legacyRow]).status, "recorded");

// 8. „Ultima dată" = scadența anterioară a aceleiași recurențe, nu rândul de azi.
assert.equal(previousOccurrence("xtb-saptamanal", [amazon, xtbPrev, exact], xtb)?.id, "review_xtb-saptamanal_2026-12-14");

console.log("OK — 8 verificări trecute");
