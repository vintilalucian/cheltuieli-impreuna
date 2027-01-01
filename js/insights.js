import { DAYS_RO, MONTHS_SHORT_RO } from "./defaults.js";
import { computeLedgerSummary, computeAccountBalances, baseEquivalentStatus, round2 } from "./ledger.js";

export function formatMoney(amount, currencySymbolOrCode = "RON") {
  const num = Number(amount) || 0;
  const formatted = new Intl.NumberFormat("ro-RO", {
    minimumFractionDigits: num % 1 === 0 ? 0 : 2,
    maximumFractionDigits: 2
  }).format(num);
  return `${formatted} ${currencySymbolOrCode}`;
}

export function computeMonthlyAnalytics(store, year, month, scope = "all", period = null) {
  const baseCur = store.state.settings.baseCurrency || "RON";
  // Perioada globală aleasă în Grafice. Când există, toate calculele de mai jos se fac pe intervalul ei,
  // nu pe luna din navigator. Fără ea, pagina se comportă exact ca înainte.
  const per = period && /^\d{4}-\d{2}-\d{2}$/.test(String(period.from || "")) && /^\d{4}-\d{2}-\d{2}$/.test(String(period.to || "")) ? period : null;
  const inRange = (d) => !!per && String(d || "") >= per.from && String(d || "") <= per.to;
  const allVisibleMonth = per
    ? store.getVisibleExpenses({ scope }).filter((e) => inRange(e.date))
    : store.getVisibleExpenses({ year, month, scope });
  const ledger = computeLedgerSummary(allVisibleMonth, { baseCurrency: store.state.isDemoMode ? null : baseCur });

  // Solduri conturi calculate conform formulei v4 (respectând vizibilitatea Proprietar email vs comun)
  const allVisible = store.getVisibleExpenses({ scope: "all" });
  const accountBalances = computeAccountBalances(
    store.state.accounts || [],
    allVisible,
    store.state.currencies || [],
    baseCur,
    store.getActiveEmail(),
    { preferLocalBalance: !store.hasHiddenPartnerRows() }
  );

  // Perioada de comparație: luna precedentă, sau intervalul de aceeași lungime dinaintea perioadei alese.
  let prevTransactions;
  if (per) {
    const from = new Date(per.from + "T12:00:00Z"), to = new Date(per.to + "T12:00:00Z");
    const span = Math.round((to - from) / 86400000) + 1;
    const prevTo = new Date(from.getTime() - 86400000).toISOString().slice(0, 10);
    const prevFrom = new Date(from.getTime() - span * 86400000).toISOString().slice(0, 10);
    prevTransactions = store.getVisibleExpenses({ scope }).filter((e) => String(e.date || "") >= prevFrom && String(e.date || "") <= prevTo);
  } else {
    const prevDate = new Date(year, month - 1, 1);
    prevTransactions = store.getVisibleExpenses({ year: prevDate.getFullYear(), month: prevDate.getMonth(), scope });
  }
  const prevLedger = computeLedgerSummary(prevTransactions, { baseCurrency: store.state.isDemoMode ? null : baseCur });

  const total = ledger.cheltuieliNete;
  const prevTotal = prevLedger.cheltuieliNete;
  const diffPrev = round2(total - prevTotal);
  const diffPrevPct = prevTotal > 0 ? Math.round((diffPrev / prevTotal) * 100) : null;

  // Tranzacții care intră în cheltuieli (cheltuieli + rambursări care reduc cheltuiala netă; exclus transferuri/investiții/ajustări)
  const expenseLike = allVisibleMonth.filter((e) => {
    const t = e.type || "cheltuiala";
    return (store.state.isDemoMode || baseEquivalentStatus(e,baseCur) !== "unverified") && (t === "cheltuiala" || (t === "venit" && String(e.category || "").toLowerCase() === "rambursari"));
  });

  // Împărțire pe parteneri (cheltuieli nete)
  let p1Total = 0;
  let p2Total = 0;
  let p1Shared = 0;
  let p2Shared = 0;

  expenseLike.forEach((e) => {
    const type = e.type || "cheltuiala";
    const val = type === "venit" ? -(Number(e.baseAmount) || 0) : (Number(e.baseAmount) || 0);
    if (store.isPartner2(e.owner)) {
      p2Total += val;
      if (!e.isPrivate) p2Shared += val;
    } else if (store.isPartner1(e.owner)) {
      p1Total += val;
      if (!e.isPrivate) p1Shared += val;
    }
  });
  p1Total = round2(Math.max(0, p1Total));
  p2Total = round2(Math.max(0, p2Total));
  p1Shared = round2(Math.max(0, p1Shared));
  p2Shared = round2(Math.max(0, p2Shared));

  // Pe categorii (cheltuieli nete)
  const catMap = new Map();
  expenseLike.forEach((e) => {
    const type = e.type || "cheltuiala";
    const val = type === "venit" ? -(Number(e.baseAmount) || 0) : (Number(e.baseAmount) || 0);
    if (val === 0) return;

    // Grupăm pe valoarea brută din rând, nu pe id-ul rezolvat: altfel categorii vechi/necunoscute
    // (ex. "imbracaminte" din import) se contopesc sub "Altele" și drill-through-ul arată altceva.
    const rawId = String(e.category || "").trim();
    const known = (store.state.categories || []).find((c) => c.id === rawId || c.name === rawId);
    const key = rawId || "fara-categorie";
    const cur = catMap.get(key) || {
      id: rawId,
      name: known ? known.name : (rawId || "Fără categorie"),
      emoji: known ? (known.emoji || known.icon) : "🏷️",
      icon: known ? (known.icon || known.emoji) : "🏷️",
      color: known ? known.color : "#8a8984",
      budget: known ? known.budget : 0,
      known: Boolean(known),
      total: 0,
      count: 0
    };
    cur.total = round2(cur.total + val);
    cur.count += 1;
    catMap.set(key, cur);
  });

  const byCategory = Array.from(catMap.values())
    .filter((c) => c.total > 0)
    .sort((a, b) => b.total - a.total)
    .map((c) => ({
      ...c,
      pct: total > 0 ? (c.total / total) * 100 : 0,
      budgetPct: c.budget > 0 ? (c.total / c.budget) * 100 : 0
    }));

  // Pe valute originale (toate tranzacțiile)
  const curMap = new Map();
  allVisibleMonth.filter(e => (e.type || "cheltuiala") !== "ajustare").forEach((e) => {
    const code = e.currency || baseCur;
    const entry = curMap.get(code) || { code, originalTotal: 0, baseTotal: 0, count: 0 };
    entry.originalTotal = round2(entry.originalTotal + (Number(e.amount) || 0));
    entry.baseTotal = round2(entry.baseTotal + (Number(e.baseAmount) || 0));
    entry.count += 1;
    curMap.set(code, entry);
  });
  const byCurrency = Array.from(curMap.values()).sort((a, b) => b.baseTotal - a.baseTotal);

  // Pe zile din lună & zile din săptămână (cheltuieli)
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const dailyTotals = Array.from({ length: daysInMonth }, (_, i) => ({ day: i + 1, total: 0 }));
  const weekdayTotals = Array.from({ length: 7 }, (_, i) => ({ dayIndex: i, name: DAYS_RO[i], total: 0, count: 0 }));

  expenseLike.forEach((e) => {
    if (!e.date || (e.type || "cheltuiala") !== "cheltuiala") return;
    const parts = e.date.split("-").map(Number);
    if (parts.length === 3) {
      const dayIdx = parts[2] - 1;
      if (dayIdx >= 0 && dayIdx < daysInMonth) {
        dailyTotals[dayIdx].total = round2(dailyTotals[dayIdx].total + (Number(e.baseAmount) || 0));
      }
      const wd = new Date(parts[0], parts[1] - 1, parts[2]).getDay();
      weekdayTotals[wd].total = round2(weekdayTotals[wd].total + (Number(e.baseAmount) || 0));
      weekdayTotals[wd].count += 1;
    }
  });

  // Perioade lungi: barele pe zi devin ilizibile, deci grupăm pe lună (peste ~2 luni).
  let bucket = "day";
  let dailySeries = dailyTotals;
  if (per) {
    const from = new Date(per.from + "T12:00:00Z"), to = new Date(per.to + "T12:00:00Z");
    const span = Math.round((to - from) / 86400000) + 1;
    if (span > 62) {
      bucket = "month";
      const map = new Map();
      expenseLike.forEach((e) => {
        if (!e.date || (e.type || "cheltuiala") !== "cheltuiala") return;
        const k = String(e.date).slice(0, 7);
        map.set(k, round2((map.get(k) || 0) + (Number(e.baseAmount) || 0)));
      });
      const keys = [];
      const cur = new Date(from.getUTCFullYear(), from.getUTCMonth(), 1);
      while (cur <= to) {
        keys.push(`${cur.getFullYear()}-${String(cur.getMonth() + 1).padStart(2, "0")}`);
        cur.setMonth(cur.getMonth() + 1);
      }
      dailySeries = keys.map((k, i) => ({ day: i + 1, label: MONTHS_SHORT_RO[Number(k.slice(5, 7)) - 1], key: k, total: map.get(k) || 0 }));
    }
  }

  // Cheltuieli pe comerciant (nete, cu numărul de tranzacții). Ce n-are comerciant se strânge separat,
  // ca totalul graficului să se lege cu cifra din capul paginii.
  const merchMap = new Map();
  let noMerchantTotal = 0;
  let noMerchantCount = 0;
  expenseLike.forEach((e) => {
    const type = e.type || "cheltuiala";
    const val = type === "venit" ? -(Number(e.baseAmount) || 0) : (Number(e.baseAmount) || 0);
    const name = String(e.merchant || "").trim();
    if (!name) { noMerchantTotal = round2(noMerchantTotal + val); noMerchantCount += 1; return; }
    const entry = merchMap.get(name) || { name, total: 0, count: 0 };
    entry.total = round2(entry.total + val);
    entry.count += 1;
    merchMap.set(name, entry);
  });
  const merchants = Array.from(merchMap.values()).sort((a, b) => b.total - a.total);
  const merchantsTotal = round2(merchants.reduce((s, m) => s + m.total, 0));

  const now = new Date();
  const isCurrentMonth = !per && now.getFullYear() === year && now.getMonth() === month;
  const periodDays = per ? Math.round((new Date(per.to + "T12:00:00Z") - new Date(per.from + "T12:00:00Z")) / 86400000) + 1 : 0;
  const elapsedDays = per ? Math.max(1, periodDays) : (isCurrentMonth ? Math.max(1, now.getDate()) : daysInMonth);
  const dailyAvg = total / elapsedDays;
  const projectedTotal = isCurrentMonth ? dailyAvg * daysInMonth : total;

  const monthlyBudget = Number(store.state.settings.monthlyBudget) || 0;
  const budgetPct = monthlyBudget > 0 ? (total / monthlyBudget) * 100 : 0;
  const remainingBudget = round2(monthlyBudget - total);

  // Trend ultimele 6 luni (cheltuieli pe parteneri)
  const trend6Months = [];
  const trendMonths = [];
  if (per) {
    const from = new Date(per.from + "T12:00:00Z"), to = new Date(per.to + "T12:00:00Z");
    const cur = new Date(from.getUTCFullYear(), from.getUTCMonth(), 1);
    while (cur <= to && trendMonths.length < 13) { trendMonths.push(new Date(cur)); cur.setMonth(cur.getMonth() + 1); }
  } else {
    for (let i = 5; i >= 0; i--) trendMonths.push(new Date(year, month - i, 1));
  }
  for (let i = 0; i < trendMonths.length; i++) {
    const d = trendMonths[i];
    const mTx = store.getVisibleExpenses({ year: d.getFullYear(), month: d.getMonth(), scope });
    let mP1 = 0;
    let mP2 = 0;
    mTx.forEach((e) => {
      if ((e.type || "cheltuiala") !== "cheltuiala" || (!store.state.isDemoMode && baseEquivalentStatus(e,baseCur) === "unverified")) return;
      if (store.isPartner2(e.owner)) mP2 += Number(e.baseAmount) || 0;
      else if (store.isPartner1(e.owner)) mP1 += Number(e.baseAmount) || 0;
    });
    trend6Months.push({
      year: d.getFullYear(),
      month: d.getMonth(),
      label: MONTHS_SHORT_RO[d.getMonth()],
      p1: round2(mP1),
      p2: round2(mP2),
      total: round2(mP1 + mP2)
    });
  }

  const insights = buildInsights({
    store, baseCur, transactions: allVisibleMonth, ledger, period: per, year, month,
    total, prevTotal, diffPrev, diffPrevPct,
    monthlyBudget, budgetPct, projectedTotal, isCurrentMonth,
    byCategory, byCurrency, weekdayTotals, p1Shared, p2Shared
  });

  return {
    baseCur,
    expenses: allVisibleMonth,
    ledger,
    accountBalances,
    count: allVisibleMonth.length,
    total,
    prevTotal,
    diffPrev,
    diffPrevPct,
    dailyAvg,
    projectedTotal,
    isCurrentMonth,
    monthlyBudget,
    budgetPct,
    remainingBudget,
    p1Total,
    p2Total,
    p1Shared,
    p2Shared,
    byCategory,
    byCurrency,
    dailyTotals: dailySeries,
    bucket,
    period: per,
    merchants,
    merchantsTotal,
    noMerchantTotal,
    noMerchantCount,
    weekdayTotals,
    trend6Months,
    insights
  };
}

const MONTHS_FULL_RO = ["ianuarie","februarie","martie","aprilie","mai","iunie","iulie","august","septembrie","octombrie","noiembrie","decembrie"];

/** Exprimă perioada folosită la calcul, ca eticheta să nu contrazică cifra. */
function periodPhrase(per, year, month) {
  const mn = (d) => MONTHS_FULL_RO[d.getUTCMonth()];
  if (!per || !per.from || !per.to) return `în ${MONTHS_FULL_RO[month]} ${year}`;
  const f = new Date(per.from + "T12:00:00Z"), t = new Date(per.to + "T12:00:00Z");
  const lastOfMonth = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate();
  const sameMonth = f.getUTCMonth() === t.getUTCMonth() && f.getUTCFullYear() === t.getUTCFullYear() && f.getUTCDate() === 1 && t.getUTCDate() === lastOfMonth;
  if (sameMonth) return `în ${mn(f)} ${f.getUTCFullYear()}`;
  const sameYear = f.getUTCFullYear() === t.getUTCFullYear() && f.getUTCMonth() === 0 && f.getUTCDate() === 1 && t.getUTCMonth() === 11 && t.getUTCDate() === 31;
  if (sameYear) return `în ${f.getUTCFullYear()}`;
  if (per.key === "3m") return "în ultimele 3 luni";
  if (per.key === "6m") return "în ultimele 6 luni";
  return `în ${f.getUTCDate()} ${mn(f).slice(0, 3)}. – ${t.getUTCDate()} ${mn(t).slice(0, 3)}. ${t.getUTCFullYear()}`;
}

/** Perioada de comparație, spusă la fel de exact. */
function comparePhrase(per, year, month) {
  if (!per || !per.from || !per.to) {
    const d = new Date(Date.UTC(year, month - 1, 1));
    return `${MONTHS_FULL_RO[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
  }
  const f = new Date(per.from + "T12:00:00Z"), t = new Date(per.to + "T12:00:00Z");
  const lastOfMonth = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate();
  const sameMonth = f.getUTCMonth() === t.getUTCMonth() && f.getUTCFullYear() === t.getUTCFullYear() && f.getUTCDate() === 1 && t.getUTCDate() === lastOfMonth;
  if (sameMonth) {
    const d = new Date(Date.UTC(f.getUTCFullYear(), f.getUTCMonth() - 1, 1));
    return `${MONTHS_FULL_RO[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
  }
  const sameYear = f.getUTCFullYear() === t.getUTCFullYear() && f.getUTCMonth() === 0 && f.getUTCDate() === 1 && t.getUTCMonth() === 11 && t.getUTCDate() === 31;
  if (sameYear) return `anul ${f.getUTCFullYear() - 1}`;
  return "perioada anterioară";
}

function buildInsights(ctx) {
  const {
    store, baseCur, transactions, ledger, period: per, year, month, prevTotal, diffPrev, diffPrevPct,
    monthlyBudget, budgetPct, projectedTotal, isCurrentMonth,
    byCategory, byCurrency, weekdayTotals, p1Shared, p2Shared
  } = ctx;

  const list = [];

  if (!transactions.length) {
    list.push({
      type: "info",
      icon: "✨",
      title: "Nicio tranzacție înregistrată încă",
      text: "Apasă butonul + de jos pentru a adăuga o cheltuială, un venit, un transfer sau o investiție."
    });
    return list;
  }

  const auditWarn = Array.isArray(store.state.auditWarnings) ? store.state.auditWarnings.filter((w) => w && w.code) : [];
  if (auditWarn.length > 0 || ledger.mismatchRows.length > 0 || ledger.invalidRows.length > 0) {
    const flagged = auditWarn.length || ledger.mismatchRows.length + ledger.invalidRows.length;
    list.push({
      type: "danger",
      icon: "🔎",
      drill: { kind: "audit" },
      title: "Verificare integritate date",
      text: `${flagged} rând(uri) semnalate în Sheet${auditWarn.length ? "" : ` (${ledger.mismatchRows.length} cu discrepanță Sumă (bază) vs Sumă × Curs, ${ledger.invalidRows.length} invalide excluse din totaluri)`}. Apasă pentru lista lor, cu motivul pe fiecare rând.`
    });
  }

  if ((ledger.approximateRows || []).length > 0) {
    list.push({
      type: "warning",
      icon: "≈",
      drill: { kind: "approx" },
      title: "Echivalente aproximative incluse",
      text: `${ledger.approximateRows.length} tranzacție(ii) folosesc cursul introdus manual. Echivalentele sunt incluse în totaluri, fără schimbarea valorilor salvate. Apasă pentru lista lor, cu cursul pe fiecare rând.`
    });
  }
  if ((ledger.exceptionRows || []).length > 0) {
    list.push({
      type: "warning",
      icon: "💱",
      drill: { kind: "exception" },
      title: "Tranzacții fără echivalent verificat",
      text: `${ledger.exceptionRows.length} tranzacție(ii) în altă monedă nu au un echivalent ${baseCur} din sursă și nu intră în totaluri. Nu folosim cursul din tabela Valute ca înlocuitor.`
    });
  }

  if (ledger.venituri > 0) {
    list.push({
      type: ledger.balantaNeta >= 0 ? "positive" : "warning",
      icon: ledger.balantaNeta >= 0 ? "💚" : "⚖️",
      drill: { kind: "balance" },
      title: `Balanță netă: ${ledger.balantaNeta >= 0 ? "+" : ""}${formatMoney(ledger.balantaNeta, baseCur)}`,
      text: `Venituri ${formatMoney(ledger.venituri, baseCur)} − Cheltuieli nete ${formatMoney(ledger.cheltuieliNete, baseCur)}${ledger.rambursariComerciant > 0 ? ` (include rambursări -${formatMoney(ledger.rambursariComerciant, baseCur)})` : ""}.`
    });
  }

  if (ledger.investitiiVolum > 0) {
    list.push({
      type: "positive",
      icon: "📈",
      drill: { kind: "type", index: "investitie" },
      title: `Investiții ${periodPhrase(per, year, month)}: ${formatMoney(ledger.investitiiVolum, baseCur)}`,
      text: "Investițiile sunt urmărite separat și nu umflă totalul cheltuielilor."
    });
  }

  if (prevTotal > 0 && diffPrevPct !== null) {
    if (diffPrevPct > 10) {
      list.push({
        type: "warning",
        icon: "📈",
        drill: { kind: "type", index: "cheltuiala" },
        title: `Cheltuieli cu ${diffPrevPct}% mai mari față de ${comparePhrase(per, year, month)}`,
        text: `Cu ${formatMoney(diffPrev, baseCur)} mai mult decât ${comparePhrase(per, year, month)} (${formatMoney(prevTotal, baseCur)}).`
      });
    } else if (diffPrevPct < -5) {
      list.push({
        type: "positive",
        icon: "🎉",
        drill: { kind: "type", index: "cheltuiala" },
        title: `Economie de ${Math.abs(diffPrevPct)}% față de ${comparePhrase(per, year, month)}`,
        text: `Sunteți cu ${formatMoney(Math.abs(diffPrev), baseCur)} sub ${comparePhrase(per, year, month)}.`
      });
    }
  }

  if (isCurrentMonth && monthlyBudget > 0) {
    if (budgetPct >= 100) {
      list.push({
        type: "danger",
        icon: "🚨",
        drill: { kind: "type", index: "cheltuiala" },
        title: "Bugetul lunar a fost depășit",
        text: `Ați atins ${Math.round(budgetPct)}% din bugetul de ${formatMoney(monthlyBudget, baseCur)}.`
      });
    } else if (projectedTotal > monthlyBudget * 1.05) {
      list.push({
        type: "warning",
        icon: "⏱️",
        drill: { kind: "type", index: "cheltuiala" },
        title: `Proiecție peste buget: ~${formatMoney(projectedTotal, baseCur)}`,
        text: `La ritmul actual, veți depăși bugetul lunar cu aproximativ ${formatMoney(projectedTotal - monthlyBudget, baseCur)}.`
      });
    }
  }

  if (byCategory.length > 0) {
    const top = byCategory[0];
    list.push({
      type: "info",
      icon: top.emoji || top.icon,
      drill: { kind: "category", index: top.id, name: top.name },
      title: `Top categorie: ${top.name} (${Math.round(top.pct)}%)`,
      text: `${formatMoney(top.total, baseCur)} din ${top.count} ${top.count === 1 ? "tranzacție" : "tranzacții"}.`
    });
  }

  const soloMember = store.isConnected() && Array.isArray(store.state.members) && store.state.members.length === 1;
  if (!soloMember && (p1Shared > 0 || p2Shared > 0)) {
    const diff = Math.abs(p1Shared - p2Shared) / 2;
    if (diff >= 10) {
      const p1Name = store.state.settings.partner1Name;
      const p2Name = store.state.settings.partner2Name;
      const payer = p1Shared < p2Shared ? p1Name : p2Name;
      const receiver = p1Shared < p2Shared ? p2Name : p1Name;
      list.push({
        type: "info",
        icon: "🤝",
        drill: { kind: "shared" },
        title: "Echilibru cheltuieli comune (50/50)",
        text: `${p1Name}: ${formatMoney(p1Shared, baseCur)} vs ${p2Name}: ${formatMoney(p2Shared, baseCur)}. Compensare 50/50: ${payer} → ${receiver} (${formatMoney(diff, baseCur)}). Apasă pentru cheltuielile comune din care iese cifra.`
      });
    }
  }

  const topDay = [...weekdayTotals].sort((a, b) => b.total - a.total)[0];
  if (topDay && topDay.total > 0) {
    list.push({
      type: "info",
      icon: "📅",
      drill: { kind: "weekday", index: topDay.dayIndex },
      title: `Ziua de vârf: ${topDay.name}`,
      text: `Cheltuieli de ${formatMoney(topDay.total, baseCur)} în zilele de ${topDay.name}.`
    });
  }

  const foreign = byCurrency.filter((c) => c.code !== baseCur);
  if (foreign.length > 0) {
    list.push({
      type: "info",
      icon: "💱",
      drill: { kind: "foreign" },
      title: "Tranzacții în alte valute",
      text: foreign.map((c) => formatMoney(c.originalTotal, c.code)).join(", ")
    });
  }

  return list;
}
