import assert from "node:assert/strict";
import fs from "node:fs";
import { computeAccountBalances, computeLedgerSummary, validateTransaction } from "./ledger.mjs";

// Regula câmpului „Sold curent" din formularul de cont: diferența dintre soldul scris și
// soldul calculat devine UN rând de ajustare (categorie actualizare-sold), iar soldul ajunge exact la cel scris.
const currencies = [
  { code: "EUR", rate: 1 },
  { code: "RON", rate: 0.2 }
];
const accounts = [
  { id: "acc-kbc", name: "KBC Luci", type: "cont bancar", currency: "EUR", initialBalance: 0, initialDate: "", owner: "vintila.lucian.ionut@gmail.com" },
  { id: "acc-taxe", name: "TAXE VIITOARE", type: "economii", currency: "EUR", initialBalance: 0, initialDate: "", owner: "comun" },
  { id: "acc-rox", name: "Revolut Roxana", type: "cont bancar", currency: "EUR", initialBalance: 0, initialDate: "", owner: "roxiada2005.rm@gmail.com" }
];
const today = "2027-01-01";
const viewer = "vintila.lucian.ionut@gmail.com";

function row(over = {}) {
  return {
    id: "r1", date: "2026-12-31", type: "cheltuiala", amount: 100, currency: "EUR", rate: 1,
    baseAmount: 100, category: "altele", description: "", merchant: "", method: "Card",
    account: "acc-kbc", toAccount: "", toAmount: null, source: "", created: "2026-12-31T10:00:00.000Z",
    ...over
  };
}
function balanceOf(rows, id, viewerEmail = viewer) {
  const a = computeAccountBalances(accounts, rows, currencies, "EUR", viewerEmail).find((x) => x.id === id);
  return a ? a.balance : null;
}
function r2(n) { return Math.round(n * 100) / 100; }

// Ce face formularul: ia soldul scris de om, scade soldul calculat și scrie un singur rând de ajustare.
function alignmentRow(id, typed, rows, viewerEmail = viewer) {
  const before = r2(balanceOf(rows, id, viewerEmail));
  const diff = r2(typed - before);
  if (Math.abs(diff) < 0.005) return null;
  return {
    id: "gheorghe-sold-" + id, date: today, type: "ajustare", amount: diff, currency: "EUR", rate: 1,
    baseAmount: diff, category: "actualizare-sold",
    description: "Aliniere sold la " + typed + " EUR (setat din formularul contului): calculat din mișcări " + before + " EUR, diferență " + diff + " EUR. Nu este cheltuială sau venit.",
    merchant: "", method: "Card", account: id, toAccount: "", toAmount: null, source: "op:test", created: today + "T10:00:00.000Z"
  };
}

// 1. Cont normal: 500 cheltuiți din 1.000 încasați => sold 500; omul scrie 370,40 => aliniere -129,60
const base = [row({ id: "a1", type: "venit", amount: 1000, baseAmount: 1000, category: "salariu" }), row({ id: "a2", amount: 500, baseAmount: 500 })];
assert.equal(balanceOf(base, "acc-kbc"), 500);
const adj1 = alignmentRow("acc-kbc", 370.4, base);
assert.equal(adj1.amount, -129.6, "diferența se calculează față de soldul calculat");
assert.equal(adj1.type, "ajustare");
assert.equal(adj1.category, "actualizare-sold");
assert.match(adj1.description, /500 EUR/);
assert.match(adj1.description, /-129.6 EUR/);
assert.match(adj1.description, /Nu este cheltuială sau venit/);
const after1 = [...base, adj1];
assert.equal(balanceOf(after1, "acc-kbc"), 370.4, "după aliniere soldul este exact cel scris");

// 2. Alinierea nu se numără ca cheltuială sau venit în totaluri
const s0 = computeLedgerSummary(base, { baseCurrency: "EUR" });
const s1 = computeLedgerSummary(after1, { baseCurrency: "EUR" });
assert.equal(s1.cheltuieliNete, s0.cheltuieliNete, "cheltuielile rămân neschimbate");
assert.equal(s1.venituri, s0.venituri, "veniturile rămân neschimbate");
assert.equal(s1.balantaNeta, s0.balantaNeta, "balanța netă rămâne neschimbată");
assert.equal(r2(s1.cheltuieliNete), 500);
assert.equal(r2(s1.venituri), 1000);
assert.equal(s0.ajustariCount, 0);
assert.equal(s1.ajustariCount, 1, "alinierea e numărată ca ajustare, nu ca cheltuială sau venit");
assert.equal(s1.invalidRows.length, 0);

// 3. Diferență 0 => nu se scrie niciun rând
assert.equal(alignmentRow("acc-kbc", 500, base), null, "sold egal => fără rând");
assert.equal(alignmentRow("acc-kbc", 500.004, base), null, "sub o jumătate de cent => fără rând");

// 4. Cont fără sold inițial (exact cazul din foaie) => funcționează
assert.equal(balanceOf(base, "acc-taxe"), 0);
const adjTaxe = alignmentRow("acc-taxe", 8000, base);
assert.equal(adjTaxe.amount, 8000);
assert.equal(balanceOf([...base, adjTaxe], "acc-taxe"), 8000, "cont fără sold inițial ajunge la soldul scris");

// 5. Contul celuilalt partener (Roxana), văzut de Lucian => se poate alinia la fel
const roxRows = [...base, row({ id: "r-rox", account: "acc-rox", amount: 212.76, baseAmount: 212.76, owner: "roxiada2005.rm@gmail.com" })];
const ROX = "roxiada2005.rm@gmail.com";
assert.equal(balanceOf(roxRows, "acc-rox", ROX), -212.76);
assert.ok(balanceOf(roxRows, "acc-rox") == null, "pentru Lucian contul Roxanei rămâne ascuns, fără sold");
const adjRox = alignmentRow("acc-rox", 787.24, roxRows, ROX);
assert.equal(adjRox.amount, 1000, "diferența pe contul Roxanei se calculează la fel");
assert.equal(balanceOf([...roxRows, adjRox], "acc-rox", ROX), 787.24);

// 6. Rândul de aliniere trece validarea de scriere (inclusiv sumă negativă)
const check = validateTransaction(adj1, { currencies, baseCurrency: "EUR" });
assert.equal(check.valid, true, "ajustarea negativă este validă: " + check.errors.join(" "));
const checkPos = validateTransaction(adjTaxe, { currencies, baseCurrency: "EUR" });
assert.equal(checkPos.valid, true);

// 7. Formularul chiar are câmpul și scrie categoria cerută (test de sursă, ca să nu se piardă la o rescriere)
const src = fs.readFileSync(new URL("../js/app.js", import.meta.url), "utf8");
assert.ok(src.includes('id="acc-current"'), "formularul de cont are câmpul Sold curent");
assert.ok(src.includes('"actualizare-sold"'), "alinierea scrie categoria actualizare-sold");
assert.ok(src.includes("Se va scrie o aliniere de "), "diferența este arătată înainte de salvare");

console.log("account-balance-form.test.mjs: 26 verificări OK");
