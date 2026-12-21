import assert from "node:assert/strict";
import { sortTransactionsByDateTime } from "./transaction-order.mjs";

const rows = [
  { id: "nike", date: "2026-12-21", description: "21.12.2026 14:13 purchase" },
  { id: "aramark-late", date: "2026-12-21", description: "Aramark, 21.12.2026 10:58, card" },
  { id: "carrefour", date: "2026-12-21", description: "Carrefour Soignies, 21.12.2026 18:09" },
  { id: "older-date", date: "2026-12-20", description: "20.12.2026 23:59" },
  { id: "wrong-date-time", date: "2026-12-21", description: "20.12.2026 23:59" },
  { id: "shape", date: "2026-12-21", description: "21.12.2026 12:21" },
  { id: "aramark-early", date: "2026-12-21", description: "21.12.2026 10:24:39" }
];
const originalOrder = rows.map((row) => row.id);
assert.deepEqual(
  sortTransactionsByDateTime(rows).map((row) => row.id),
  ["carrefour", "nike", "shape", "aramark-late", "aramark-early", "wrong-date-time", "older-date"]
);
assert.deepEqual(rows.map((row) => row.id), originalOrder, "sorting must not mutate the source list");

const queued = { id: "queued", date: "2026-12-21", created: "2026-12-21T18:30:00.000Z", pendingSync: true };
assert.equal(sortTransactionsByDateTime([rows[0], queued])[0].id, "queued", "date-only queued entries use write time as a fallback");
const olderPaymentDate = { id: "older-payment-date", date: "2026-12-20", created: "2026-12-22T23:00:00.000Z" };
assert.equal(sortTransactionsByDateTime([olderPaymentDate, rows[0]])[0].id, "nike", "payment date stays primary over the fallback timestamp");

const filtered = rows.filter((row) => row.id !== "carrefour");
assert.deepEqual(sortTransactionsByDateTime(filtered).map((row) => row.id), ["nike", "shape", "aramark-late", "aramark-early", "wrong-date-time", "older-date"]);
console.log("transaction-order tests passed");
