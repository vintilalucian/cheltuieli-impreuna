import assert from "node:assert/strict";
import { computeAccountBalances } from "./ledger.mjs";

// O aliniere de sold care încă nu a fost confirmată de server nu mișcă soldul:
// contul păstrează soldul vechi până când scrierea ajunge în foaie. Dacă scrierea eșuează,
// soldul rămâne cel vechi, iar rândul rămâne vizibil în listă, în așteptare.
const currencies = [{ code: "EUR", rate: 1 }];
const accounts = [{ id: "acc", name: "Revolut", type: "cont bancar", currency: "EUR", initialBalance: 0, initialDate: "", owner: "comun" }];
const row = (over = {}) => ({ id: "r1", date: "2027-01-01", type: "cheltuiala", amount: 100, currency: "EUR", rate: 1, baseAmount: 100, category: "altele", description: "", merchant: "", method: "Card", account: "acc", toAccount: "", toAmount: null, source: "", created: "2027-01-01T09:00:00.000Z", ...over });
const balance = (rows) => computeAccountBalances(accounts, rows, currencies, "EUR", null)[0].balance;

const base = [row({ id: "c1", amount: 100, baseAmount: 100 }), row({ id: "v1", type: "venit", amount: 500, baseAmount: 500, category: "salariu" })];
assert.equal(balance(base), 400);

const pendingAdj = row({ id: "adj1", type: "ajustare", amount: 29.6, baseAmount: 29.6, category: "actualizare-sold", pendingSync: true });
assert.equal(balance([...base, pendingAdj]), 400, "alinierea în așteptare nu mișcă soldul");

const confirmedAdj = { ...pendingAdj, pendingSync: false };
assert.equal(balance([...base, confirmedAdj]), 429.6, "după confirmare soldul se mută");

// O cheltuială în așteptare se comportă ca înainte (nu e aliniere).
const pendingExpense = row({ id: "e1", amount: 50, baseAmount: 50, pendingSync: true });
assert.equal(balance([...base, pendingExpense]), 350, "cheltuielile în așteptare intră în sold ca înainte");

// Alinierea confirmată rămâne în sold și după o reîncărcare a listei.
assert.equal(balance([...base, confirmedAdj, pendingExpense]), 379.6);

console.log("pending-adjustment.test.mjs: 5 verificări OK");
