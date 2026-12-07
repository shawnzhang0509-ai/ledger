import type { BookLine, BooksReport } from "@/lib/books";
import { cnyView, type Rates } from "@/lib/fx";
import { isStockBuy, OPEX_CATEGORIES, SALES_ACCOUNT, type SplitEntry, type SplitReport } from "@/lib/split";
import type { StockItem } from "@/lib/stock";

// 报表 (owner 2026-12-07: 要出整体的按照人民币为计价基础的利润表和资产负债表). Dropshipping: a car is bought in yuan only
// after it sold, so there is no stock on the balance sheet; what the business has is money — NZD from Trade Me in
// someone's account, yuan from a 换汇, and the odd car bought ahead (囤货) — and what it owes is the partners' 垫付.
// Sales still missing a cost have their own line; whatever doesn't add up shows as 待核对, never hidden.

export type IncomeMonth = {
  month: string; sales: number; open: number;        // sales with every cost in / still missing a cost (left out)
  revenue: number; purchase: number; air: number; courier: number; fee: number; gp: number;
  opex: number; opexBy: Record<string, number>; fx: number; net: number;
  fxHeld: number;   // 汇兑损益 on the NZD not yet changed, at today's rate (IAS 21: cash in a foreign currency is re-valued at
                    // the period's end, the difference goes to profit); in the current month, 0 in the others
};
export type BsLine = { label: string; cny: number; nzd?: number; note?: string };
export type Statements = {
  asOf: string; rate: number; rateDay: string;        // today's CNY per NZD, used for everything still in NZD
  held: { nzd: number; fx: number };                  // the NZD not yet changed, and its 汇兑损益 at today's rate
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
  const rate = view.held.todayRate, live = rows.filter((e) => !e.voided);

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
  // worth today's rate, and the difference is 汇兑损益 not yet realised. Each person's 分账 balance: below 0 they hold
  // the business's money, above 0 it owes them.
  const hist = (e: SplitEntry) => e.cny ?? e.nzd * rateOn(e.day);
  const lineRate = (l: BookLine) => (l.rate > 0 ? l.rate : rateOn((l.dateSold || books.asOf).slice(0, 10)));
  const salesCny = books.lines.reduce((t, l) => t + (l.price + l.shipping - l.fee) * lineRate(l), 0);
  const people = split.people.map((p) => {
    const mine = (f: (e: SplitEntry) => boolean) => live.filter(f).reduce((t, e) => t + hist(e), 0);
    const cny = mine((e) => e.who === p.who && e.kind === "advance") + mine((e) => e.who === p.who && e.kind === "transfer")
      - mine((e) => e.to === p.who && e.kind === "transfer") - (p.who === SALES_ACCOUNT ? salesCny : 0);
    return { ...p, cny };
  });
  const exchanged = live.filter((e) => e.kind === "exchange");
  const outNzd = exchanged.reduce((t, e) => t + e.nzd, 0), inCny = exchanged.reduce((t, e) => t + (e.cny ?? 0), 0);
  const outBook = view.exchanges.reduce((t, x) => t + x.nzd * x.bookRate, 0);
  const capitalRows = live.filter((e) => e.kind === "capital");
  const capital = capitalRows.reduce((t, e) => t + e.nzd, 0), capitalCny = capitalRows.reduce((t, e) => t + hist(e), 0);
  const holding = people.filter((p) => p.balance < 0);
  const nzdCash = Math.max(0, holding.reduce((t, p) => t - p.balance, 0) + capital - outNzd);
  const cashBook = holding.reduce((t, p) => t - p.cny, 0) + capitalCny - outBook;   // what that NZD was booked at
  const stockBuys = live.filter(isStockBuy).reduce((t, e) => t + hist(e), 0);
  const unsold = stock.filter((i) => i.status !== "Sold");
  const stockCars = unsold.reduce((t, i) => {
    const r = i.exchangeRate > 0 ? i.exchangeRate : rate;
    return t + (i.purchaseCostCny > 0 ? i.purchaseCostCny + (i.airFreight + i.courierCost) * r : i.landedCost * r);
  }, 0);
  const assets: BsLine[] = [
    { label: "💵 纽币（还没换）", nzd: r2(nzdCash), cny: r2(nzdCash * rate),
      note: holding.length ? `在 ${holding.map((p) => p.name).join("、")} 手上，按今天汇率` : "按今天汇率" },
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
  // 还没换的纽币 at today's rate (owner 2026-12-07: 汇兑损益还是没体现…利润表上也没有): into this month's 利润表, so 净利润
  // and 累计净利润 carry it; when it is changed, a 换汇 makes it 已换 at the real rate
  const unrealized = r2(nzdCash * rate - cashBook);
  const thisMonth = books.asOf.slice(0, 7);
  let cur = list.find((m) => m.month === thisMonth);
  if (!cur && unrealized) list.unshift(cur = { ...blank(thisMonth) });
  if (cur && unrealized) {
    cur.fxHeld = unrealized;
    cur.net = r2(cur.net + unrealized);
    total.fxHeld = unrealized;
    total.net = r2(total.net + unrealized);
  }
  const known = r2(capitalCny + total.net + openCny);
  const equity: BsLine[] = [
    ...(capitalCny ? [{ label: "出资", nzd: r2(capital), cny: r2(capitalCny) }] : []),
    { label: "📈 累计净利润（利润表）", cny: total.net, ...(unrealized ? { note: `含还没换的纽币的汇兑损益 ${unrealized < 0 ? "−" : ""}¥${Math.abs(unrealized).toFixed(2)}` } : {}) },
    ...(open.length ? [{ label: `🧾 没算清的 ${open.length} 单`, cny: openCny, note: "钱收到了，成本还没填齐；填齐就进利润表" }] : []),
    { label: "❓ 待核对", cny: r2(equityTotal - known), note: "重复记的、没记的都在这里；对得上就是 0" },
  ];
  return { asOf: books.asOf, rate, rateDay: view.rateDay, held: { nzd: r2(nzdCash), fx: unrealized }, income: { months: list, total },
    balance: { assets, liabilities, equity, assetsTotal, liabilitiesTotal, equityTotal } };
}
