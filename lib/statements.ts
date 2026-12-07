import type { BookLine, BooksReport } from "@/lib/books";
import { cnyView, type Rates } from "@/lib/fx";
import { isStockBuy, OPEX_CATEGORIES, SALES_ACCOUNT, splitReport, type SplitEntry, type SplitReport } from "@/lib/split";
import type { StockItem } from "@/lib/stock";

// 报表 (owner 2026-12-07: 要出整体的按照人民币为计价基础的利润表和资产负债表). Dropshipping: a car is bought in yuan only
// after it sold, so there is no stock on the balance sheet; what the business has is money — NZD from Trade Me in
// someone's account, yuan from a 换汇, and the odd car bought ahead (囤货) — and what it owes is the partners' 垫付.
// Sales still missing a cost have their own line; whatever doesn't add up shows as 待核对, never hidden.

export type IncomeMonth = {
  month: string; sales: number; open: number;        // sales with every cost in / still missing a cost (left out)
  revenue: number; purchase: number; air: number; courier: number; fee: number; gp: number;
  opex: number; opexBy: Record<string, number>; fx: number; net: number;
  fxHeld: number;   // 未实现汇兑损益: the NZD still held, re-valued at the spot rate twice a week (each Monday and Thursday,
                    // owner 2026-12-07: 汇率每周取两次 spot rate 就行了); each month the change since the last month's
};
export type BsLine = { label: string; cny: number; nzd?: number; note?: string };
export type Statements = {
  asOf: string; rate: number; rateDay: string;        // the last re-valuation's spot rate (Mon / Thu), for everything still in NZD
  held: { nzd: number; fx: number };                  // the NZD not yet changed, and its 未实现汇兑损益 so far
  income: { months: IncomeMonth[]; total: IncomeMonth };
  balance: { assets: BsLine[]; liabilities: BsLine[]; equity: BsLine[]; assetsTotal: number; liabilitiesTotal: number; equityTotal: number };
};

const r2 = (n: number) => Math.round(n * 100) / 100;
const blank = (month: string): IncomeMonth => ({ month, sales: 0, open: 0, revenue: 0, purchase: 0, air: 0, courier: 0, fee: 0, gp: 0,
  opex: 0, opexBy: {}, fx: 0, fxHeld: 0, net: 0 });

export function statements(books: BooksReport, rows: SplitEntry[], split: SplitReport, rates: Rates, stock: StockItem[] = []): Statements | null {
  const view = cnyView(books.lines, books.months, rows, rates);
  if (!view) return null;
  const days = Object.keys(rates).sort();
  const rateOn = (day: string) => rates[days.filter((d) => d <= day).pop() ?? days[0]];
  const live = rows.filter((e) => !e.voided);
  // re-valued each Monday and Thursday at that day's spot (the ECB reference, or the last one before it)
  const today = books.asOf.slice(0, 10);
  const first = [...books.lines.map((l) => (l.dateSold || "").slice(0, 10)), ...live.map((e) => e.day)].filter(Boolean).sort()[0] ?? today;
  const revals: string[] = [];
  for (let d = new Date(`${first}T00:00:00Z`); d.toISOString().slice(0, 10) <= today; d.setUTCDate(d.getUTCDate() + 1))
    if (d.getUTCDay() === 1 || d.getUTCDay() === 4) revals.push(d.toISOString().slice(0, 10));
  const rateDay = revals[revals.length - 1] ?? today, rate = rateOn(rateDay);

  // 利润表: each sale at its own day's rate, the purchase as the yuan paid
  const months = new Map<string, IncomeMonth>();
  const at = (key: string) => months.get(key) ?? months.set(key, blank(key)).get(key)!;
  for (const l of books.lines) {
    if (!l.dateSold) continue;
    const m = at(l.dateSold.slice(0, 7));
    if (!l.complete) { m.open++; continue; }
    const r = l.rate > 0 ? l.rate : rateOn(l.dateSold.slice(0, 10));
    m.sales++;
    m.revenue += (l.price + l.shipping) * r;
    m.purchase += l.cny > 0 ? l.cny : l.purchase * r;
    m.air += l.air * r; m.courier += l.courier * r; m.fee += l.fee * r;
  }
  for (const e of live) {
    if (e.kind !== "advance" || !OPEX_CATEGORIES.includes(e.category ?? "")) continue;
    const m = at(e.day.slice(0, 7)), v = e.cny ?? e.nzd * rateOn(e.day);
    m.opex += v;
    m.opexBy[e.category!] = (m.opexBy[e.category!] ?? 0) + v;
  }
  for (const v of view.months) if (v.fx) at(v.month).fx += v.fx;
  const total = blank("累计");
  const list = Array.from(months.values()).map((m) => {
    const out: IncomeMonth = { ...m, revenue: r2(m.revenue), purchase: r2(m.purchase), air: r2(m.air), courier: r2(m.courier), fee: r2(m.fee),
      opex: r2(m.opex), fx: r2(m.fx), opexBy: Object.fromEntries(Object.entries(m.opexBy).map(([k, v]) => [k, r2(v)])), gp: 0, net: 0 };
    out.gp = r2(out.revenue - out.purchase - out.air - out.courier - out.fee);
    out.net = r2(out.gp - out.opex + out.fx);
    for (const k of ["sales", "open", "revenue", "purchase", "air", "courier", "fee", "gp", "opex", "fx", "net"] as const) total[k] = r2(total[k] + out[k]);
    for (const [k, v] of Object.entries(out.opexBy)) total.opexBy[k] = r2((total.opexBy[k] ?? 0) + v);
    return out;
  }).sort((a, b) => b.month.localeCompare(a.month));

  // 资产负债表, today. Everything at the rate of the day it happened (yuan is the base); only the NZD still held is
  // re-valued, at the last Monday's or Thursday's spot, and the difference is 未实现汇兑损益. Each person's 分账 balance: below 0 they hold
  // the business's money, above 0 it owes them.
  const hist = (e: SplitEntry) => e.cny ?? e.nzd * rateOn(e.day);
  const lineRate = (l: BookLine) => (l.rate > 0 ? l.rate : rateOn((l.dateSold || books.asOf).slice(0, 10)));
  // the NZD the business holds (in someone's hands, or put in) and the yuan it was booked at, by a day (null: now)
  const cashAt = (upTo: string | null) => {
    const ls = upTo ? books.lines.filter((l) => l.dateSold && l.dateSold.slice(0, 10) <= upTo) : books.lines;
    const rs = upTo ? live.filter((e) => e.day <= upTo) : live;
    const sp = upTo ? splitReport(rs, ls.reduce((t, l) => t + l.price + l.shipping - l.fee, 0),
      ls.reduce((t, l) => t + l.purchase + l.air + l.courier, 0)) : split;
    const salesCny = ls.reduce((t, l) => t + (l.price + l.shipping - l.fee) * lineRate(l), 0);
    const mine = (f: (e: SplitEntry) => boolean) => rs.filter(f).reduce((t, e) => t + hist(e), 0);
    const people = sp.people.map((p) => ({ ...p, cny: mine((e) => e.who === p.who && e.kind === "advance")
      + mine((e) => e.who === p.who && e.kind === "transfer") - mine((e) => e.to === p.who && e.kind === "transfer")
      - (p.who === SALES_ACCOUNT ? salesCny : 0) }));
    const exchanged = rs.filter((e) => e.kind === "exchange");
    const outNzd = exchanged.reduce((t, e) => t + e.nzd, 0);
    const outBook = view.exchanges.filter((x) => !upTo || x.day <= upTo).reduce((t, x) => t + x.nzd * x.bookRate, 0);
    const capitalRows = rs.filter((e) => e.kind === "capital");
    const capital = capitalRows.reduce((t, e) => t + e.nzd, 0), capitalCny = capitalRows.reduce((t, e) => t + hist(e), 0);
    const holding = people.filter((p) => p.balance < 0);
    return { people, holding, exchanged, capital, capitalCny,
      nzd: Math.max(0, holding.reduce((t, p) => t - p.balance, 0) + capital - outNzd),
      book: holding.reduce((t, p) => t - p.cny, 0) + capitalCny - outBook };   // what that NZD was booked at
  };
  const now = cashAt(null);
  const { people, holding, exchanged, capital, capitalCny } = now, nzdCash = now.nzd, cashBook = now.book;
  const inCny = exchanged.reduce((t, e) => t + (e.cny ?? 0), 0);
  const stockBuys = live.filter(isStockBuy).reduce((t, e) => t + hist(e), 0);
  const unsold = stock.filter((i) => i.status !== "Sold");
  const stockCars = unsold.reduce((t, i) => {
    const r = i.exchangeRate > 0 ? i.exchangeRate : rate;
    return t + (i.purchaseCostCny > 0 ? i.purchaseCostCny + (i.airFreight + i.courierCost) * r : i.landedCost * r);
  }, 0);
  const assets: BsLine[] = [
    { label: "💵 纽币（还没换）", nzd: r2(nzdCash), cny: r2(nzdCash * rate),
      note: `${holding.length ? `在 ${holding.map((p) => p.name).join("、")} 手上，` : ""}按 ${rateDay.slice(5)} 的 spot ${rate}（每周一、四重估）` },
    { label: "🇨🇳 人民币（换汇换来的）", cny: r2(inCny), note: exchanged.length ? `${exchanged.length} 笔换汇` : "还没记换汇" },
    ...(stockBuys ? [{ label: "📦 囤货（已付款，还没卖）", cny: r2(stockBuys), note: "分账里记成「囤货」的进货" }] : []),
    ...(unsold.length ? [{ label: `📦 库存里的车（${unsold.length} 台）`, cny: r2(stockCars), note: "库存页登记的，按成本" }] : []),
  ];
  const liabilities: BsLine[] = [
    ...people.filter((p) => p.balance > 0).map((p) => ({ label: `欠 ${p.name}（垫付）`, nzd: p.balance, cny: r2(Math.max(0, p.cny)),
      note: "按付钱那天的汇率" })),
    ...(split.costs_unnamed > 0 ? [{ label: "⚠️ 没写明谁付的成本", nzd: split.costs_unnamed, cny: r2(split.costs_unnamed * rate),
      note: "以后补写明是谁付的，再分到人" }] : []),
  ];
  const assetsTotal = r2(assets.reduce((t, l) => t + l.cny, 0)), liabilitiesTotal = r2(liabilities.reduce((t, l) => t + l.cny, 0));
  const equityTotal = r2(assetsTotal - liabilitiesTotal);
  // sales whose costs aren't all in: the money came, the 利润表 leaves them out until they're complete
  const open = books.lines.filter((l) => !l.complete && !l.returned);
  const openCny = r2(open.reduce((t, l) => {
    const r = lineRate(l);
    return t + (l.price + l.shipping - l.fee - l.air - l.courier) * r - (l.cny > 0 ? l.cny : l.purchase * r);
  }, 0));
  // 未实现汇兑损益 (owner 2026-12-07: 没换也要计入未实现汇兑损益，换了就要进已实现汇兑损益): the NZD held, at the last
  // re-valuation's spot, less what it was booked at. Each month's 利润表 gets the change since the month before (its
  // last Monday or Thursday); a 换汇 takes its NZD out at the real rate, as 已实现 (lib/fx.ts), and its part here goes.
  const unrealized = r2(nzdCash * rate - cashBook);
  const thisMonth = today.slice(0, 7);
  const lastIn = new Map<string, string>();
  for (const d of revals) lastIn.set(d.slice(0, 7), d);
  let before = 0;
  for (const month of Array.from(new Set(Array.from(lastIn.keys()).concat(thisMonth))).sort()) {
    let u = unrealized;
    if (month !== thisMonth) {
      const d = lastIn.get(month)!, c = cashAt(d);
      u = r2(c.nzd * rateOn(d) - c.book);
    }
    const change = r2(u - before);
    before = u;
    if (!change) continue;
    let m = list.find((x) => x.month === month);
    if (!m) { list.push(m = blank(month)); list.sort((a, b) => b.month.localeCompare(a.month)); }
    m.fxHeld = change;
    m.net = r2(m.net + change);
    total.fxHeld = r2(total.fxHeld + change);
    total.net = r2(total.net + change);
  }
  const known = r2(capitalCny + total.net + openCny);
  const equity: BsLine[] = [
    ...(capitalCny ? [{ label: "出资", nzd: r2(capital), cny: r2(capitalCny) }] : []),
    { label: "📈 累计净利润（利润表）", cny: total.net, ...(unrealized ? { note: `含未实现汇兑损益 ${unrealized < 0 ? "−" : ""}¥${Math.abs(unrealized).toFixed(2)}` } : {}) },
    ...(open.length ? [{ label: `🧾 没算清的 ${open.length} 单`, cny: openCny, note: "钱收到了，成本还没填齐；填齐就进利润表" }] : []),
    { label: "❓ 待核对", cny: r2(equityTotal - known), note: "重复记的、没记的都在这里；对得上就是 0" },
  ];
  return { asOf: books.asOf, rate, rateDay, held: { nzd: r2(nzdCash), fx: unrealized }, income: { months: list, total },
    balance: { assets, liabilities, equity, assetsTotal, liabilitiesTotal, equityTotal } };
}
