import { store } from "./store.js";
import { pushDeleteAccount } from "./sheets-api.js";

/* Patch-uri mici peste aplicația de bază (aditive, fără atingerea datelor):
 * 1. conflictele de versiune vechi se închid singure când lista s-a schimbat deja în foaie;
 * 2. contul fără tranzacții poate fi șters din formularul de editare.
 */

const ARCHIVE_KEY = "buget_familie_acknowledged_conflicts_v1";
const TABLE_OPS = {
  saveCategories: "categories",
  saveAccounts: "accounts",
  saveCurrencies: "currencies",
  saveSettings: "settings",
  saveMerchant: "merchants",
};

function toast(text, ms) {
  const box = document.querySelector("#toast-container");
  if (!box) return;
  const el = document.createElement("div");
  el.className = "toast";
  el.textContent = text;
  box.appendChild(el);
  setTimeout(() => {
    el.style.opacity = "0";
    el.style.transition = "opacity 0.25s";
    setTimeout(() => el.remove(), 260);
  }, ms || 6000);
}

function archiveFailure(entry, reason) {
  let list = [];
  try {
    const raw = JSON.parse(localStorage.getItem(ARCHIVE_KEY) || "[]");
    if (Array.isArray(raw)) list = raw;
  } catch (e) {
    list = [];
  }
  list.push({
    acknowledgedAt: new Date().toISOString(),
    reason: reason,
    failed: entry,
  });
  try {
    localStorage.setItem(ARCHIVE_KEY, JSON.stringify(list));
    return true;
  } catch (e) {
    return false;
  }
}

/* Un conflict de versiune rămâne util doar cât timp lista din foaie e încă la versiunea
 * pe care a plecat cererea. Dacă serverul a trecut mai departe, cererea respinsă nu mai
 * poate fi aplicată: o arhivăm local (diagnostic) și scoatem bannerul.
 */
let resolving = false;
function resolveStaleConflicts() {
  if (resolving) return;
  const st = store.state;
  const queue = st.failedQueue || [];
  if (!queue.length || !store.isConnected()) return;
  const versions = st.tableVersions || {};
  let dropped = 0;
  const kept = [];
  for (const failed of queue) {
    const table = failed && failed.op ? TABLE_OPS[failed.op.type] : null;
    const current = table ? Number(versions[table]) : NaN;
    const expected = failed && failed.op ? Number(failed.op.expectedVersion) : NaN;
    const stale =
      failed &&
      failed.errorCode === "VERSION_CONFLICT" &&
      table &&
      isFinite(current) &&
      isFinite(expected) &&
      current > expected;
    if (!stale) {
      kept.push(failed);
      continue;
    }
    if (!archiveFailure(failed, "server-version-moved-past-rejected-save")) {
      kept.push(failed);
      continue;
    }
    dropped++;
  }
  if (!dropped) return;
  resolving = true;
  try {
    st.failedQueue = kept;
    store.emit();
    toast(
      dropped === 1
        ? "Am închis un conflict vechi: lista se schimbase deja în foaie. Copia a rămas salvată pe acest telefon."
        : "Am închis " + dropped + " conflicte vechi: listele se schimbaseră deja în foaie. Copiile au rămas salvate pe acest telefon.",
      8000,
    );
  } finally {
    resolving = false;
  }
}

/* Conturi: formularul de editare nu avea buton de ștergere. Îl adăugăm doar pentru un cont
 * fără nicio tranzacție, ca soldurile și istoricul să rămână intacte; altfel îndrumăm la arhivare.
 */
let lastAccountId = "";
function installAccountDelete() {
  const modal = document.getElementById("modal-main");
  if (!modal) return;
  document.addEventListener(
    "click",
    (e) => {
      const el = e.target && e.target.closest ? e.target.closest("[data-open-account]") : null;
      if (el) lastAccountId = el.dataset.openAccount || "";
    },
    true,
  );
  const accountForForm = (form) => {
    const field = form.querySelector("#acc-name");
    const name = field ? field.value : "";
    const accounts = store.state.accounts || [];
    if (lastAccountId) {
      const byId = accounts.find((a) => a.id === lastAccountId);
      if (byId && byId.name === name) return byId;
    }
    const same = accounts.filter((a) => a.name === name);
    return same.length === 1 ? same[0] : null;
  };
  const removeAccount = async (acc, btn, status) => {
    const used = (store.state.expenses || []).filter(
      (x) => x.account === acc.id || x.toAccount === acc.id,
    ).length;
    if (used) {
      status.textContent =
        "Contul are " +
        used +
        " tranzacții înregistrate. Ștergerea ar rupe soldul și istoricul. Pune „Stare: Arhivat” și îl scoți din liste fără să pierzi nimic.";
      return;
    }
    if (
      !confirm(
        "Ștergi definitiv contul „" +
          acc.name +
          "”? Nu are nicio tranzacție înregistrată, deci soldurile nu se schimbă.",
      )
    )
      return;
    btn.disabled = true;
    status.textContent = "Se șterge contul…";
    try {
      const { webAppUrl, pin } = store.state.connection;
      const versions = store.state.tableVersions || {};
      const res = await pushDeleteAccount(webAppUrl, pin, acc.id, versions.accounts);
      store.state.accounts = Array.isArray(res && res.accounts)
        ? res.accounts
        : (store.state.accounts || []).filter((a) => a.id !== acc.id);
      if (res && res.version) versions.accounts = res.version;
      store.state.tableVersions = versions;
      store.emit();
      const close = document.querySelector("#modal-main [data-close-modal]");
      if (close) close.click();
      toast("Cont șters: " + acc.name + ". Soldurile au rămas aceleași.");
    } catch (err) {
      btn.disabled = false;
      status.textContent =
        "Ștergerea nu a reușit: " +
        ((err && err.message) || err) +
        ". Contul a rămas neschimbat.";
    }
  };
  const apply = () => {
    const form = modal.querySelector("#form-acc");
    if (!form || form.querySelector("[data-acc-del]")) return;
    const acc = accountForForm(form);
    if (!acc) return;
    const row = form.querySelector(".btn-row");
    if (!row) return;
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "btn btn-danger";
    btn.dataset.accDel = "1";
    btn.textContent = "🗑️ Șterge contul";
    const status = document.createElement("p");
    status.className = "card-sub";
    status.setAttribute("role", "status");
    btn.addEventListener("click", () => removeAccount(acc, btn, status));
    row.style.justifyContent = "space-between";
    row.insertBefore(btn, row.firstChild);
    form.appendChild(status);
  };
  new MutationObserver(apply).observe(modal, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ["class"],
  });
  apply();
}

resolveStaleConflicts();
store.subscribe(() => resolveStaleConflicts());
installAccountDelete();

/* Config pentru notificarea de seară: service worker-ul are nevoie de URL-ul aplicației și de
   cheia de acces ca să ceară scadențele zilei când primește push-ul. Fără ele, textul rămâne generic. */
function sendPushConfig() {
  if (!("serviceWorker" in navigator)) return;
  let state = null;
  try { state = JSON.parse(localStorage.getItem("buget_familie_state_v4") || "null"); } catch (e) { return; }
  const c = state && state.connection;
  if (!c || !c.webAppUrl || !c.pin) return;
  navigator.serviceWorker.ready.then((reg) => {
    const target = reg.active || navigator.serviceWorker.controller;
    if (target) target.postMessage({ type: "BF_PUSH_CONFIG", webAppUrl: c.webAppUrl, pin: c.pin });
  }).catch(() => {});
}
let pushCfgTimer = null;
function schedulePushConfig() { clearTimeout(pushCfgTimer); pushCfgTimer = setTimeout(sendPushConfig, 1500); }
window.addEventListener("load", schedulePushConfig);
store.subscribe(schedulePushConfig);
if (navigator.serviceWorker) navigator.serviceWorker.addEventListener("controllerchange", schedulePushConfig);
