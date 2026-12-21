// Selectorul de perioadă din Grafice: o singură alegere, sus, care se aplică tuturor cardurilor din pagină.
// Alegerea stă în localStorage, deci se păstrează când redeschide aplicația. Nu atinge datele și nu scrie în foaie.
import { MONTHS_SHORT_RO } from "./defaults.js";

const KEY = "buget_familie_period_v1";
const D = (d) => new Date(d + "T12:00:00Z");
const iso = (d) => d.toISOString().slice(0, 10);
const fmt = (s) => {
  const d = D(s);
  return `${d.getUTCDate()} ${MONTHS_SHORT_RO[d.getUTCMonth()].toLowerCase()}. ${d.getUTCFullYear()}`;
};

export const PRESETS = [
  { key: "current", label: "Luna curentă" },
  { key: "prev", label: "Luna trecută" },
  { key: "3m", label: "3 luni" },
  { key: "6m", label: "6 luni" },
  { key: "year", label: "Anul curent" },
  { key: "lastyear", label: "Anul trecut" },
  { key: "custom", label: "Personalizat…" }
];

function rangeFor(key, today = new Date()) {
  const y = today.getFullYear();
  const m = today.getMonth();
  const first = (yy, mm) => iso(new Date(Date.UTC(yy, mm, 1)));
  const last = (yy, mm) => iso(new Date(Date.UTC(yy, mm + 1, 0)));
  switch (key) {
    case "current": return { from: first(y, m), to: last(y, m) };
    case "prev": return { from: first(y, m - 1), to: last(y, m - 1) };
    case "3m": return { from: first(y, m - 2), to: last(y, m) };
    case "6m": return { from: first(y, m - 5), to: last(y, m) };
    case "year": return { from: `${y}-01-01`, to: `${y}-12-31` };
    case "lastyear": return { from: `${y - 1}-01-01`, to: `${y - 1}-12-31` };
    default: return { from: first(y, m), to: last(y, m) };
  }
}

export function getPeriod() {
  let saved = null;
  try { saved = JSON.parse(localStorage.getItem(KEY) || "null"); } catch { saved = null; }
  const key = saved && PRESETS.some((p) => p.key === saved.key) ? saved.key : "current";
  if (key === "custom" && saved && saved.from && saved.to && saved.from <= saved.to) {
    return { key, label: "Personalizat", from: saved.from, to: saved.to };
  }
  const r = rangeFor(key);
  return { key, label: (PRESETS.find((p) => p.key === key) || {}).label || "", from: r.from, to: r.to };
}

export function setPeriod(next) {
  try { localStorage.setItem(KEY, JSON.stringify(next)); } catch { /* fără localStorage rămâne pe implicit */ }
}

// Re-randează pagina Grafice prin însuși handlerul aplicației (click pe intrarea de meniu).
function rerender() {
  const btn = document.querySelector('.nav-item[data-view="analytics"], .side-btn[data-view="analytics"]');
  if (btn) btn.click();
}

export function periodCard(period, analytics) {
  const chips = PRESETS.map((p) => `<button type="button" class="period-chip" data-period-key="${p.key}" aria-pressed="${period.key === p.key}">${p.label}</button>`).join("");
  const count = analytics ? analytics.count : 0;
  const total = analytics ? analytics.total : 0;
  const money = new Intl.NumberFormat("ro-RO", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(total || 0);
  const custom = period.key === "custom"
    ? `<div class="period-custom"><div><label for="period-from">De la</label><input class="input" type="date" id="period-from" value="${period.from}"></div><div><label for="period-to">Până la</label><input class="input" type="date" id="period-to" value="${period.to}"></div><button type="button" class="btn btn-primary" id="period-apply">Aplică</button></div>`
    : "";
  return `<section class="card" data-period-card="1">
    <div class="card-header"><div><h2 class="card-title">Perioadă</h2><div class="card-sub">Se aplică tuturor graficelor și cardurilor din pagină. Rămâne aleasă și când redeschizi aplicația.</div></div></div>
    <div class="period-bar" role="group" aria-label="Perioadă">${chips}</div>
    <div class="period-range"><b>${fmt(period.from)} – ${fmt(period.to)}</b><span>${count} tranzacții</span><span>cheltuieli nete ${money} EUR</span></div>
    ${custom}
  </section>`;
}

export function installPeriodControls() {
  document.addEventListener("click", (event) => {
    const chip = event.target.closest("[data-period-key]");
    if (chip) {
      const key = chip.dataset.periodKey;
      if (key === "custom") {
        const cur = getPeriod();
        setPeriod({ key: "custom", from: cur.from, to: cur.to });
      } else {
        const r = rangeFor(key);
        setPeriod({ key, from: r.from, to: r.to });
      }
      rerender();
      return;
    }
    if (event.target.closest("#period-apply")) {
      const from = (document.querySelector("#period-from") || {}).value;
      const to = (document.querySelector("#period-to") || {}).value;
      if (!from || !to || from > to) return;
      setPeriod({ key: "custom", from, to });
      rerender();
    }
  });
}
