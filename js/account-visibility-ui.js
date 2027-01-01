// Conturi ascunse: dispărute din listă, din grupuri, din selectoare și din totaluri, dar cu istoricul intact.
// Un singur loc le arată din nou: rândul discret „Arată conturile ascunse (n)" de sub lista de conturi.
import { store } from "./store.js";
import { computeAccountBalances } from "./ledger.js";
import { hiddenAccounts, canHardDelete, countAccountRows, activeAccountPayload, hiddenAccountPayload, accountState } from "./account-visibility-core.js";
import { pushDeleteAccount } from "./sheets-api.js";

function toast(message, ms = 5000) {
  const box = document.getElementById("toast-container");
  if (!box) return;
  const el = document.createElement("div");
  el.className = "toast";
  el.textContent = message;
  box.append(el);
  setTimeout(() => el.remove(), ms);
}

function money(value, currency) {
  const n = Math.round((Number(value) || 0) * 100) / 100;
  const text = Number.isInteger(n) ? String(n) : n.toFixed(2).replace(".", ",");
  return `${text} ${currency || ""}`.trim();
}

function balancesById() {
  const base = (store.state.settings && store.state.settings.baseCurrency) || "RON";
  const rows = computeAccountBalances(
    store.state.accounts || [],
    store.getVisibleExpenses({ scope: "all" }),
    store.state.currencies || [],
    base,
    store.getActiveEmail()
  );
  const map = {};
  rows.forEach((r) => { map[r.id] = r; });
  return map;
}

async function setAccountState(acc, nextState) {
  const entry = nextState === "ascuns" ? hiddenAccountPayload(acc) : activeAccountPayload(acc);
  const versions = store.state.tableVersions || {};
  await store.saveAccount(entry, versions.accounts);
  toast(nextState === "ascuns" ? `Cont ascuns: ${acc.name}. Istoricul rămâne în foaie.` : `Cont arătat din nou: ${acc.name}.`);
}

async function removeAccountForever(acc) {
  const used = countAccountRows(acc.id, store.state.expenses || []);
  if (used) {
    toast(`Contul are ${used} mișcări, deci nu se poate șterge. Lasă-l ascuns.`, 6000);
    return;
  }
  if (!confirm(`Ștergi definitiv contul „${acc.name}"? Nu are nicio mișcare, deci soldurile nu se schimbă.`)) return;
  const { webAppUrl, pin } = store.state.connection;
  const versions = store.state.tableVersions || {};
  const res = await pushDeleteAccount(webAppUrl, pin, acc.id, versions.accounts);
  store.state.accounts = Array.isArray(res && res.accounts) ? res.accounts : (store.state.accounts || []).filter((a) => a.id !== acc.id);
  if (res && res.version) versions.accounts = res.version;
  store.state.tableVersions = versions;
  store.emit();
  toast(`Cont șters definitiv: ${acc.name}.`);
}

const STYLE_ID = "hid-accounts-style";
function ensureStyles() {
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement("style");
  style.id = STYLE_ID;
  style.textContent = `
    .hid-card{display:flex;flex-direction:column;gap:10px;width:100%;min-width:0;box-sizing:border-box;
      padding:12px 14px;border:1px solid rgba(255,255,255,.08);border-radius:12px;background:rgba(255,255,255,.02)}
    .hid-main{min-width:0;display:flex;flex-direction:column;gap:4px}
    .hid-name{font-weight:700;line-height:1.3;overflow-wrap:anywhere;word-break:break-word}
    .hid-meta{font-size:.82rem;line-height:1.35;opacity:.75;overflow-wrap:anywhere;word-break:break-word}
    .hid-actions{display:flex;flex-wrap:wrap;gap:8px;min-width:0}
    .hid-actions .btn{flex:0 1 auto;min-width:0;white-space:nowrap;max-width:100%}
    @media (max-width:520px){.hid-actions{flex-direction:column}.hid-actions .btn{width:100%;white-space:normal}}
  `;
  document.head.append(style);
}

function renderHiddenList(container, revealed, refresh) {
  ensureStyles();
  const list = hiddenAccounts(store.state.accounts || []);
  const balances = balancesById();
  container.innerHTML = "";
  if (!list.length) return;
  const title = document.createElement("p");
  title.className = "card-sub";
  title.textContent = revealed
    ? `Conturi ascunse (${list.length}) — nu apar în listă, în selectoare sau în totaluri.`
    : "";
  if (revealed) container.append(title);
  if (!revealed) return;
  list.forEach((acc) => {
    const bal = balances[acc.id];
    const card = document.createElement("div");
    card.className = "hid-card";
    card.setAttribute("data-hidden-account", acc.id);

    const main = document.createElement("div");
    main.className = "hid-main";
    const name = document.createElement("div");
    name.className = "hid-name";
    name.textContent = `${acc.name} (Ascuns)`;
    const sub = document.createElement("div");
    sub.className = "hid-meta";
    const balText = bal && bal.balanceKnown !== false ? money(bal ? bal.balance : 0, acc.currency) : "sold necunoscut";
    sub.textContent = `${acc.type || "cont"} • ${balText}`;
    main.append(name, sub);

    const actions = document.createElement("div");
    actions.className = "hid-actions";
    const show = document.createElement("button");
    show.type = "button";
    show.className = "btn btn-secondary";
    show.textContent = "Arată din nou";
    show.addEventListener("click", async () => {
      show.disabled = true;
      try { await setAccountState(acc, "activ"); refresh(); } catch (e) { show.disabled = false; toast("Nu a reușit: " + (e.message || e), 6000); }
    });
    const del = document.createElement("button");
    del.type = "button";
    del.className = "btn btn-danger";
    del.textContent = "Șterge definitiv";
    const rows = countAccountRows(acc.id, store.state.expenses || []);
    if (rows) {
      del.disabled = true;
      del.title = `Are ${rows} mișcări; se poate doar ascunde.`;
    }
    del.addEventListener("click", async () => {
      del.disabled = true;
      try { await removeAccountForever(acc); refresh(); } catch (e) { del.disabled = false; toast("Ștergerea nu a reușit: " + (e.message || e), 6000); }
    });
    actions.append(show, del);
    card.append(main, actions);
    container.append(card);
  });
}

export function installAccountVisibility() {
  if (!store || store.__accountVisibilityInstalled) return;
  store.__accountVisibilityInstalled = true;
  let revealed = false;

  const viewRoot = () => document.getElementById("view-root");

  const refresh = () => {
    const root = viewRoot();
    const host = root && root.querySelector("[data-hidden-accounts]");
    if (host) paint(host);
  };

  const paint = (host) => {
    const list = hiddenAccounts(store.state.accounts || []);
    host.innerHTML = "";
    if (!list.length) return;
    const card = document.createElement("section");
    card.className = "card";
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "btn btn-secondary";
    btn.textContent = revealed ? "Ascunde la loc conturile ascunse" : `Arată conturile ascunse (${list.length})`;
    btn.addEventListener("click", () => { revealed = !revealed; paint(host); });
    const body = document.createElement("div");
    renderHiddenList(body, revealed, refresh);
    card.append(btn, body);
    host.append(card);
  };

  const mount = () => {
    const root = viewRoot();
    if (!root) return;
    const isAccountsView = Boolean(root.querySelector("[data-open-account]")) || /Total conturi/.test(root.textContent || "");
    const existing = root.querySelector("[data-hidden-accounts]");
    if (!isAccountsView) { if (existing) existing.remove(); return; }
    if (existing && existing.isConnected) return;
    const host = document.createElement("div");
    host.setAttribute("data-hidden-accounts", "1");
    root.append(host);
    paint(host);
  };

  let scheduled = false;
  const scheduleMount = () => {
    if (scheduled) return;
    scheduled = true;
    setTimeout(() => { scheduled = false; mount(); }, 150);
  };

  // Pagina poate fi re-randată (uneori chiar nodul #view-root e înlocuit), deci urmărim tot body-ul,
  // cu o verificare periodică de siguranță, ca rândul să reapară după fiecare randare.
  new MutationObserver(scheduleMount).observe(document.body, { childList: true, subtree: true });
  setInterval(mount, 2000);
  store.subscribe(() => setTimeout(() => { const root = viewRoot(); const host = root && root.querySelector("[data-hidden-accounts]"); if (host) paint(host); else scheduleMount(); }, 0));
  mount();
}

installAccountVisibility();
