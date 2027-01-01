import assert from "node:assert/strict";
import { computeAccountBalances, computeLedgerSummary, validateTransaction } from "./ledger.mjs";

// Cont fictiv în EUR, ca în foaia reală („Luci Revolut"): sold inițial 0, fără dată de pornire.
const accounts = [
  { id: "acc-eur", name: "Revolut", type: "cont bancar", currency: "EUR", initialBalance: 0, initialDate: "", owner: "comun" },
  { id: "acc-ron", name: "Credit apartament", type: "credit", currency: "RON", initialBalance: 0, initialDate: "", owner: "comun" }
];
const currencies = [
  { code: "EUR", rate: 1 },
  { code: "RON", rate: 0.2 }
];

function balances(rows) {
  return computeAccountBalances(accounts, rows, currencies, "EUR", null);
}
function bal(rows, id = "acc-eur") {
  return balances(rows).find((a) => a.id === id).balance;
}

function row(over = {}) {
  return {
    id: "t1",
    date: "2026-12-31",
    type: "cheltuiala",
    amount: 500,
    currency: "RON",
    rate: 5.323,
    baseAmount: 93.94,
    category: "credite",
    description: "",
    merchant: "",
    method: "Card",
    account: "acc-eur",
    toAccount: "",
    toAmount: null,
    source: "",
    created: "2026-12-31T09:32:00.000Z",
    ...over
  };
}

// 1. Cursul e scris invers (5,323 în loc de 0,1879), dar „Sumă (bază)" e corectă: soldul urmează Sumă (bază).
assert.equal(bal([row()]), -93.94, "soldul trebuie să folosească Sumă (bază), nu Sumă × Curs");

// 2. Fără „Sumă (bază)" se păstrează comportamentul vechi (Sumă × Curs), ca să nu se schimbe rândurile vechi.
assert.equal(bal([row({ baseAmount: "" })]), -2661.5);
assert.equal(bal([row({ baseAmount: null })]), -2661.5);

// 3. Foaia întoarce uneori numerele ca text.
assert.equal(bal([row({ baseAmount: "93.94" })]), -93.94);

// 4. Ajustarea rămâne o mișcare cu semn, cu Sumă (bază) respectată.
assert.equal(bal([row({ id: "a1", type: "ajustare", amount: -39.64, currency: "EUR", rate: 1, baseAmount: -39.64 })]), -39.64);
assert.equal(bal([row({ id: "a2", type: "ajustare", amount: -39.64, currency: "RON", rate: 0.2, baseAmount: -7.93 })]), -7.93);

// 5. Transferul: sursa scade cu Sumă (bază), destinația primește Sumă destinație.
const transfer = row({ id: "tr1", type: "transfer", toAccount: "acc-ron", toAmount: 500, baseAmount: 93.94 });
assert.equal(bal([transfer]), -93.94, "sursa trebuie să scadă 93,94, nu 2.661,50");
assert.equal(bal([transfer], "acc-ron"), 500, "destinația primește suma în moneda ei");

// 6. Rândul în moneda contului nu trece prin conversie.
assert.equal(bal([row({ id: "e1", amount: 12.5, currency: "EUR", rate: 1, baseAmount: 12.5 })]), -12.5);

// 7. Soldul și totalurile folosesc acum aceeași sursă: „Sumă (bază)".
//    (Un rând cu curs incoerent e scos din totaluri ca „fără echivalent verificat" — comportament existent —
//     iar soldul îl numără la Sumă (bază), nu la Sumă × Curs.)
const coherent = row({ rate: 0.18788 });
assert.equal(bal([coherent]), -93.94);
assert.equal(computeLedgerSummary([coherent], { baseCurrency: "EUR" }).cheltuieliBrute, 93.94);
const incoherent = row();
assert.equal(computeLedgerSummary([incoherent], { baseCurrency: "EUR" }).cheltuieliBrute, 0);
assert.equal(bal([incoherent]), -93.94);

// 8. Suma pe mai multe rânduri, exact ca ziua de 31 dec din foaia reală.
const day = [
  row({ id: "r1", amount: 11, currency: "EUR", rate: 1, baseAmount: 11 }),
  row({ id: "r2", amount: 6, currency: "EUR", rate: 1, baseAmount: 6 }),
  row({ id: "r3", amount: 2.98, currency: "EUR", rate: 1, baseAmount: 2.98 }),
  row()
];
assert.equal(bal(day), -113.92);


// 9. Un cont fără „Sold inițial" pornește de la 0: soldul e o cifră reală, nu „necunoscut".
const zeroAcc = [{ id: "acc-zero", name: "Cont nou", type: "cont bancar", currency: "EUR", initialBalance: "", initialDate: "", owner: "comun" }];
const z = computeAccountBalances(zeroAcc, [row({ id: "z1", account: "acc-zero", amount: 12.5, currency: "EUR", rate: 1, baseAmount: 12.5 })], currencies, "EUR", null)[0];
assert.equal(z.balance, -12.5);
assert.equal(z.balanceKnown, true, "fără sold inițial, soldul se calculează din 0 și e cunoscut");

// 10. Transfer fără cont destinație: piciorul sursă contează, rândul rămâne invalid pentru audit.
const noDest = { id: "nd1", date: "2026-06-03", type: "transfer", amount: 2000, currency: "EUR", rate: 1, baseAmount: 2000, category: "", description: "Returnare împrumut", merchant: "", method: "Transfer bancar", account: "acc-eur", toAccount: "", toAmount: null, source: "", created: "2026-06-03T00:00:00.000Z" };
assert.equal(validateTransaction(noDest).valid, false, "rândul rămâne invalid, ca să apară în audit");
assert.equal(bal([noDest]), -2000, "sursa trebuie să scadă, nu să fie sărită");
assert.equal(bal([{ ...noDest, id: "nd2", amount: -5 }]), 0, "un transfer cu sumă invalidă rămâne ignorat");

// 11. O aliniere cu amprentă stricată nu mai ascunde soldul: se arată calculat, cu o notă.
const accRec = { id: "acc-rec", name: "Cont aliniat", type: "cont bancar", currency: "EUR", initialBalance: 0, initialDate: "", owner: "comun" };
const recRow = { id: "rec1", date: "2026-11-22", type: "ajustare", amount: 100, currency: "EUR", rate: 1, baseAmount: 100, category: "actualizare-sold", description: "", merchant: "", method: "", account: "acc-rec", toAccount: "", toAmount: null, source: 'tb-reconcile-v1:{"account":"acc-rec","currency":"EUR","target":100,"before":0,"at":"2026-11-22T14:37:03.972Z","fingerprint":"00000000"}', created: "2026-11-22T14:37:03.972Z" };
const recRes = computeAccountBalances([accRec], [recRow], currencies, "EUR", null)[0];
assert.equal(recRes.balance, 100);
assert.equal(recRes.balanceKnown, true, "amprenta stricată nu mai declară soldul necunoscut");
assert.match(String(recRes.reconciliationWarning || ""), /aliniere/);


// 12. Soldul de pe server (instantaneul backendului) se folosește doar când vederea ascunde rânduri.
const snapAcc = { id: "acc-snap", name: "Cont cu instantaneu", type: "cont bancar", currency: "EUR", initialBalance: 0, initialDate: "", owner: "comun",
  serverBalanceSnapshot: { schema: 1, viewer: "vintila.lucian.ionut@gmail.com", balance: 999, baseBalance: 999, balanceKnown: false, visibleFingerprint: "deadbeef" } };
const snapRow = row({ id: "s1", account: "acc-snap", amount: 10, currency: "EUR", rate: 1, baseAmount: 10 });
const viewer = "vintila.lucian.ionut@gmail.com";
const withSnap = computeAccountBalances([snapAcc], [snapRow], currencies, "EUR", viewer)[0];
assert.equal(withSnap.serverBalancePending, true, "implicit, instantaneul e luat în seamă");
assert.match(String(withSnap.reconciliationWarning || ""), /Sincronizarea/);
const localFirst = computeAccountBalances([snapAcc], [snapRow], currencies, "EUR", viewer, { preferLocalBalance: true })[0];
assert.equal(localFirst.balance, -10, "cu preferLocalBalance, soldul calculat local câștigă");
assert.equal(localFirst.serverBalancePending, undefined);
assert.equal(String(localFirst.reconciliationWarning || ""), "");

console.log("balance.test.mjs: 29 verificări OK");
