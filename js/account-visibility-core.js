// Cele trei stări ale unui cont, într-un singur loc:
//   activ   - apare peste tot, intră în totaluri
//   arhivat - rămâne în listă, dar în grupa „Excluse din banii disponibili" (comportamentul de dinainte)
//   ascuns  - dispare din interfață (listă, grupuri, selectoare, grafice) și din totaluri; istoricul rămâne în foaie
//             și continuă să conteze pentru celălalt capăt al transferurilor.
export const ACCOUNT_STATES = ["activ", "arhivat", "ascuns"];

export function accountState(acc) {
  if (!acc) return "activ";
  const raw = String(acc.status || "").trim().toLowerCase();
  if (raw === "ascuns" || raw === "hidden" || acc.hidden === true) return "ascuns";
  if (raw === "arhivat" || acc.archived === true || acc.archived === "yes") return "arhivat";
  return "activ";
}

export function isHiddenAccount(acc) {
  return accountState(acc) === "ascuns";
}

export function isArchivedAccount(acc) {
  return accountState(acc) === "arhivat";
}

/** Conturile care se văd în listă și intră în totaluri (ascunse afară). */
export function visibleAccounts(accounts) {
  return (accounts || []).filter((a) => a && !isHiddenAccount(a));
}

export function hiddenAccounts(accounts) {
  return (accounts || []).filter((a) => a && isHiddenAccount(a));
}

/** Conturile pentru selectoare (formular de tranzacție, filtre, grafice): fără ascunse, fără arhivate. */
export function selectableAccounts(accounts, isVisible = () => true) {
  return (accounts || []).filter((a) => a && !isHiddenAccount(a) && !isArchivedAccount(a) && isVisible(a));
}

/** Ștergerea definitivă e permisă doar unui cont fără nicio mișcare (ca în backend). */
export function countAccountRows(accountId, expenses) {
  const id = String(accountId || "");
  if (!id) return 0;
  return (expenses || []).filter((t) => t && (String(t.account || "") === id || String(t.toAccount || "") === id)).length;
}

export function canHardDelete(accountId, expenses) {
  return countAccountRows(accountId, expenses) === 0;
}

/** Contul așa cum se trimite la server când îl ascundem: starea explicită, fără arhivare. */
export function hiddenAccountPayload(acc) {
  return { ...acc, archived: false, status: "ascuns", hidden: true };
}

export function activeAccountPayload(acc) {
  return { ...acc, archived: false, status: "activ", hidden: false };
}
