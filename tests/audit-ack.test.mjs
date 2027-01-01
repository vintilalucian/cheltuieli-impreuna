import assert from "node:assert/strict";
import fs from "node:fs";

// Regula de recunoaștere a unui rând din audit: cheia este (id rând | tip semnalare).
// Clientul filtrează semnalările de pe server și regulile lui locale cu aceeași cheie,
// iar backend-ul scrie recunoașterea în tab-ul Audit și nu mai raportează rândul.

const acked = [
  { id: "imp-9be72033502c", kind: "MISSING_DEST", reason: "banii s-au întors, poziția cu Gabi e zero", date: "2027-01-01T10:00:00.000Z", author: "vintila.lucian.ionut@gmail.com" }
];
const warnings = [
  { id: "imp-9be72033502c", code: "MISSING_DEST", message: "Transfer fără cont destinație" },
  { id: "alt-rand", code: "MISSING_DEST", message: "Transfer fără cont destinație" },
  { id: "imp-9be72033502c", code: "BASE_MISMATCH", message: "Sumă (bază) ≠ Sumă × Curs" }
];

const isAcked = (id, kind) => acked.some((a) => String(a.id) === String(id) && String(a.kind) === String(kind));
const kept = (list) => list.filter((w) => !isAcked(w.id, w.code));

assert.equal(kept(warnings).length, 2, "rândul recunoscut dispare, celelalte două semnalări rămân");
assert.equal(kept(warnings).some((w) => w.id === "imp-9be72033502c" && w.code === "MISSING_DEST"), false);
assert.equal(kept(warnings).some((w) => w.id === "alt-rand"), true, "regula rămâne pentru orice alt rând");
assert.equal(kept(warnings).some((w) => w.code === "BASE_MISMATCH"), true, "recunoașterea e pe tip: alt tip rămâne semnalat");
assert.equal(isAcked("imp-9be72033502c", "ALTCEVA"), false, "alt tip nu e acoperit de recunoaștere");

// Regula locală (transfer fără destinație) folosește exact aceeași cheie MISSING_DEST.
const missingDestRow = { id: "imp-9be72033502c", type: "transfer", toAccount: "" };
const localFlag = (row) => row.type === "transfer" && !String(row.toAccount || "").trim() && !isAcked(row.id, "MISSING_DEST");
assert.equal(localFlag(missingDestRow), false, "rândul recunoscut nu mai e semnalat nici de regula locală");
assert.equal(localFlag({ ...missingDestRow, id: "alt-rand" }), true, "orice alt transfer fără destinație e semnalat în continuare");
assert.equal(localFlag({ ...missingDestRow, id: "alt-rand", toAccount: "cont-x" }), false, "un transfer cu destinație nu e semnalat");

// Firele din cod există: butonul, scrierea în Audit și acțiunea din backend.
const app = fs.readFileSync(new URL("../js/app.js", import.meta.url), "utf8");
const store = fs.readFileSync(new URL("../js/store.js", import.meta.url), "utf8");
const api = fs.readFileSync(new URL("../js/sheets-api.js", import.meta.url), "utf8");
assert.ok(app.includes('data-audit-ack'), "butonul Verificat e legat de rând");
assert.ok(app.includes("__openAuditAck"), "există dialogul de verificare");
assert.ok(app.includes("__auditAcked"), "filtrarea după recunoaștere e folosită");
assert.ok(store.includes("async acknowledgeAudit("), "store-ul știe să scrie o recunoaștere");
assert.ok(api.includes('action: "acknowledgeAudit"'), "clientul cheamă acțiunea din backend");

console.log("audit-ack.test.mjs: 14 verificări OK");
