import assert from "node:assert/strict";
import { findDuplicateCandidates, duplicateKey, duplicateWarningText } from "./duplicate-guard.mjs";

const base = { type: "transfer", amount: 200, currency: "EUR", account: "cont-kbc-luci-0fa0", toAccount: "cont-revolut-roxana-c4d3" };
const roxRow = { ...base, id: "agent-v1:roxana-instinct:wa-20261229-200eur-transfer", date: "2026-12-29", owner: "roxiada2005.rm@gmail.com" };
const ours = { ...base, id: "gheorghe-transfer-200-kbc-revolut-roxana-2026-12-30", date: "2026-12-30", owner: "vintila.lucian.ionut@gmail.com" };

// 1. Cazul real: 29.12 scris de Roxana, 30.12 scris de noi -> candidat.
let c = findDuplicateCandidates(ours, [roxRow, ours]);
assert.equal(c.length, 1, "duplicatul din celălalt tab e prins");
assert.equal(c[0].id, roxRow.id, "candidatul e rândul Roxanei");
assert.equal(c[0].dayDiff, -1, "candidatul e cu o zi mai devreme");

// 2. Când verificăm rândul Roxanei, cel din 30.12 e candidat (simetric).
c = findDuplicateCandidates(roxRow, [roxRow, ours]);
assert.equal(c.length, 1, "detecția e simetrică între tab-uri");

// 3. Direcție inversă între aceleași conturi -> tot candidat.
c = findDuplicateCandidates({ ...base, id: "x", date: "2026-12-30", account: base.toAccount, toAccount: base.account }, [roxRow]);
assert.equal(c.length, 1, "transferul invers între aceleași conturi e prins");

// 4. Sumă diferită -> nu.
c = findDuplicateCandidates({ ...base, id: "x", date: "2026-12-30", amount: 150 }, [roxRow]);
assert.equal(c.length, 0, "sume diferite nu sunt duplicate");

// 5. Peste fereastra de 3 zile -> nu.
c = findDuplicateCandidates({ ...base, id: "x", date: "2027-01-02" }, [roxRow]);
assert.equal(c.length, 0, "peste 3 zile nu mai e candidat");

// 6. Exact la 3 zile -> da (fereastra e inclusivă).
c = findDuplicateCandidates({ ...base, id: "x", date: "2027-01-01" }, [roxRow]);
assert.equal(c.length, 1, "la 3 zile diferență încă e candidat");

// 7. Alt cont -> nu.
c = findDuplicateCandidates({ ...base, id: "x", date: "2026-12-30", toAccount: "cont-raiffeisen-roxana" }, [roxRow]);
assert.equal(c.length, 0, "conturi diferite nu sunt duplicate");

// 8. Transfer cu destinație lipsă -> nu produce candidat (nu putem stabili perechea).
c = findDuplicateCandidates({ ...base, id: "x", date: "2026-12-30", toAccount: "" }, [roxRow]);
assert.equal(c.length, 0, "rândul fără destinație nu e comparat");

// 9. Nu e transfer (cheltuială) -> nu.
c = findDuplicateCandidates({ ...base, id: "x", date: "2026-12-30", type: "cheltuiala" }, [roxRow]);
assert.equal(c.length, 0, "doar transferurile se compară");

// 10. Același rând nu e duplicatul lui însuși.
c = findDuplicateCandidates(ours, [ours]);
assert.equal(c.length, 0, "rândul nu se compară cu el însuși");

// 11. Cheie stabilă pentru confirmare + text de avertizare.
const cands = findDuplicateCandidates(ours, [roxRow]);
assert.equal(duplicateKey(cands), roxRow.id, "cheia confirmării e id-ul candidatului");
const text = duplicateWarningText(cands, { "cont-kbc-luci-0fa0": "KBC Luci", "cont-revolut-roxana-c4d3": "Revolut Roxana" });
assert.ok(text.includes("Posibil duplicat"), "textul avertizează");
assert.ok(text.includes("200 EUR"), "textul arată suma");
assert.ok(text.includes("KBC Luci") && text.includes("Revolut Roxana"), "textul arată conturile");
assert.ok(text.includes("2026-12-29"), "textul arată data rândului existent");

console.log("duplicate-guard: 11 verificări OK");
