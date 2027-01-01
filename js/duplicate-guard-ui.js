// Avertizare înainte de scriere: un transfer cu aceeași sumă, între aceleași conturi, la câteva zile,
// e oprit cu un dialog care arată rândul existent (din oricare tab) și cere o decizie explicită.
import { store } from "./store.js";
import { findDuplicateCandidates, duplicateWarningText, duplicateKey } from "./duplicate-guard.js";

function accountName(id) {
  const acc = (store.state.accounts || []).find((a) => a && a.id === id);
  return acc ? acc.name : (id || "?");
}

function candidateNames() {
  const map = {};
  (store.state.accounts || []).forEach((a) => { if (a && a.id) map[a.id] = a.name; });
  return map;
}

function openDialog(candidates) {
  const names = candidateNames();
  return new Promise((resolve) => {
    const overlay = document.createElement("div");
    overlay.className = "modal-backdrop open";
    overlay.setAttribute("data-dup-guard", "true");
    overlay.setAttribute("role", "dialog");
    overlay.setAttribute("aria-modal", "true");
    const sheet = document.createElement("div");
    sheet.className = "modal-sheet";
    const card = document.createElement("section");
    card.className = "card";
    const title = document.createElement("h3");
    title.textContent = "Posibil transfer duplicat";
    const note = document.createElement("p");
    note.textContent = duplicateWarningText(candidates, names);
    const list = document.createElement("ul");
    candidates.slice(0, 5).forEach((c) => {
      const li = document.createElement("li");
      li.textContent = `${c.amount} ${c.currency} — ${accountName(c.account)} → ${accountName(c.toAccount)}, ${c.date}${c.owner ? `, scris de ${c.owner}` : ""}${c.description ? ` (${c.description.slice(0, 80)})` : ""}`;
      list.append(li);
    });
    const hint = document.createElement("p");
    hint.textContent = "Dacă e același transfer, anulează: rândul nou nu se scrie. Dacă sunt două transferuri reale cu aceeași sumă, confirmă și rândul se salvează normal.";
    const keep = document.createElement("button");
    keep.type = "button";
    keep.className = "btn btn-secondary";
    keep.textContent = "Anulează (nu salva)";
    const save = document.createElement("button");
    save.type = "button";
    save.className = "btn btn-primary";
    save.textContent = "Sunt două transferuri diferite, salvează";
    const close = (answer) => { overlay.remove(); resolve(answer); };
    keep.addEventListener("click", () => close({ confirmed: false }));
    save.addEventListener("click", () => close({ confirmed: true }));
    overlay.addEventListener("keydown", (e) => { if (e.key === "Escape") close({ confirmed: false }); });
    card.append(title, note, list, hint, keep, save);
    sheet.append(card);
    overlay.append(sheet);
    document.body.append(overlay);
    keep.focus();
  });
}

export function installDuplicateGuard() {
  if (!store || store.__duplicateGuardInstalled) return;
  store.__duplicateGuardInstalled = true;
  const originalTransfer = store.addTransfer.bind(store);
  store.addTransfer = async function guardedTransfer(params, options = {}) {
    try {
      if (params && !params.duplicateConfirmed) {
        const draft = { ...params, type: "transfer" };
        const candidates = findDuplicateCandidates(draft, store.state.expenses || []);
        if (candidates.length) {
          const answer = await openDialog(candidates);
          if (!answer.confirmed) {
            const key = duplicateKey(candidates);
            const error = new Error(`Transfer anulat: există deja ${candidates[0].amount} ${candidates[0].currency} între aceleași conturi pe ${candidates[0].date}. Nu am scris nimic.`);
            error.duplicateOf = key;
            throw error;
          }
          params = { ...params, duplicateConfirmed: true, duplicateAckOf: duplicateKey(candidates) };
        }
      }
    } catch (error) {
      if (error && error.duplicateOf) throw error;
      throw error;
    }
    return originalTransfer(params, options);
  };
}

installDuplicateGuard();
