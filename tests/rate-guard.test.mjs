import assert from "node:assert/strict";
import { validateTransaction, checkRateAgainstTable } from "./ledger.mjs";

// Tabelul de valute ca în fila „Valute" (curs față de moneda de bază EUR).
const currencies = [
  { code: "EUR", rate: 1 },
  { code: "RON", rate: 0.2 },
  { code: "USD", rate: 0.88 },
  { code: "GBP", rate: 1.16 }
];
const baseCurrency = "EUR";
const guard = { currencies, baseCurrency };

function row(over = {}) {
  return {
    id: "x1",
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
const errorsOf = (tx) => validateTransaction(tx, guard).errors;
const hasRateError = (tx) => errorsOf(tx).some((e) => e.startsWith("INVALID_RATE"));

// 1. Cazul real din 31 dec: curs inversat (5,323 în loc de 0,1879) se refuză la scriere.
assert.equal(hasRateError(row()), true);
assert.match(errorsOf(row()).join(" "), /INVALID_RATE: Cursul 5\.323 pare scris invers/);

// 2. Cursul corect trece.
assert.equal(validateTransaction(row({ rate: 0.18788 }), guard).valid, true);

// 3. Cursul din tabel trece (0,2).
assert.equal(validateTransaction(row({ rate: 0.2, baseAmount: 100 }), guard).valid, true);

// 4. Derivă rezonabilă de curs (25%) trece.
assert.equal(validateTransaction(row({ rate: 0.25, baseAmount: 125 }), guard).valid, true);

// 5. Curs „1" pe un rând în RON e implauzibil (de 5 ori peste tabel) și se refuză.
assert.equal(hasRateError(row({ rate: 1, baseAmount: 500 })), true);

// 6. Rândul în moneda de bază cu curs 1 trece; cu curs inversat nu.
assert.equal(validateTransaction(row({ currency: "EUR", rate: 1, baseAmount: 500 }), guard).valid, true);
assert.equal(hasRateError(row({ currency: "EUR", rate: 5.323, baseAmount: 500 })), true);

// 7. Valută care nu e în tabel: nu se poate verifica, deci nu blocăm.
assert.equal(validateTransaction(row({ currency: "CHF", rate: 1.05, baseAmount: 525 }), guard).valid, true);

// 8. Compatibilitate: fără tabelul de valute (apelurile vechi) nu se schimbă nimic.
assert.equal(validateTransaction(row()).valid, true);

// 9. Verificarea directă, pentru mesaj și pentru teste viitoare.
const inverted = checkRateAgainstTable("RON", 5.323, currencies, "EUR");
assert.equal(inverted.checked, true);
assert.equal(inverted.inverted, true);
assert.equal(inverted.expected, 0.2);
const ok = checkRateAgainstTable("RON", 0.18788, currencies, "EUR");
assert.equal(ok.inverted, false);
assert.equal(ok.implausible, false);
assert.equal(checkRateAgainstTable("RON", 5.323, null, "EUR").checked, false);

console.log("rate-guard.test.mjs: 16 verificări OK");
