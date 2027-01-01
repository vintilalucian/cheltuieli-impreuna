import assert from "node:assert/strict";
import { accountState, isHiddenAccount, visibleAccounts, hiddenAccounts, selectableAccounts, canHardDelete, countAccountRows, hiddenAccountPayload, activeAccountPayload } from "./account-visibility-core.mjs";

const accs = [
  { id: "a", name: "Activ", status: "activ", archived: false },
  { id: "b", name: "Arhivat", status: "arhivat", archived: true },
  { id: "c", name: "Ascuns", status: "ascuns", archived: false },
  { id: "d", name: "Fara status", archived: false },
  { id: "e", name: "Ascuns vechi", hidden: true }
];

assert.equal(accountState(accs[0]), "activ");
assert.equal(accountState(accs[1]), "arhivat");
assert.equal(accountState(accs[2]), "ascuns");
assert.equal(accountState(accs[3]), "activ");
assert.equal(accountState(null), "activ");
assert.equal(accountState({ archived: "yes" }), "arhivat", "compatibilitate cu forma veche");

assert.equal(isHiddenAccount(accs[2]), true);
assert.equal(isHiddenAccount(accs[1]), false);

assert.deepEqual(visibleAccounts(accs).map(a => a.id), ["a", "b", "d"], "ascunsele ies din listă, arhivatele rămân");
assert.deepEqual(hiddenAccounts(accs).map(a => a.id), ["c", "e"]);
assert.deepEqual(selectableAccounts(accs).map(a => a.id), ["a", "d"], "în selectoare nu intră nici arhivate, nici ascunse");
assert.deepEqual(selectableAccounts(accs, a => a.id !== "d").map(a => a.id), ["a"], "respectă și vizibilitatea per utilizator");

const rows = [
  { id: "t1", account: "c", toAccount: "a" },
  { id: "t2", account: "a", toAccount: "c" },
  { id: "t3", account: "b", toAccount: "" }
];
assert.equal(countAccountRows("c", rows), 2);
assert.equal(countAccountRows("a", rows), 2);
assert.equal(countAccountRows("b", rows), 1);
assert.equal(canHardDelete("c", rows), false, "un cont cu mișcări nu se șterge");
assert.equal(canHardDelete("zzz", rows), true, "un cont fără mișcări se poate șterge");

const hidden = hiddenAccountPayload({ id: "x", name: "X", status: "activ", archived: false });
assert.equal(hidden.status, "ascuns");
assert.equal(hidden.archived, false);
assert.equal(hidden.hidden, true);
const back = activeAccountPayload({ id: "x", name: "X", status: "ascuns", archived: false, hidden: true });
assert.equal(back.status, "activ");
assert.equal(back.hidden, false);

console.log("account-visibility: 18 verificări OK");
