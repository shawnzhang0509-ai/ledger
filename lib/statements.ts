import type { BooksReport } from "@/lib/books";
import { cnyView, type Rates } from "@/lib/fx";
import { OPEX_CATEGORIES, PEOPLE, type Person, type SplitEntry, type SplitReport } from "@/lib/split";

// 报表 (owner 2026-12-07: 要出整体的按照人民币为计价基础的利润表和资产负债表). Dropshipping: a car is bought in yuan only
// after it sold, so there is no stock on the balance sheet; what the business has is money — NZD from Trade Me in
// someone's account, yuan from a 换汇 — and what it owes is the partners' 垫付. A first frame (owner: 先把总的框出来):
// the costs nobody named yet stay one line, and whatever doesn't add up shows as 待核对, never hidden.

export type IncomeMonth = {
  month: string; sales: number; open: number;        // sales with every cost in / still missing a cost (left out)
  revenue: number; purchase: number; air: number; courier: number; fee: number; gp: number;
  opex: number; opexBy: Record<string, number>; fx: number; net: number;
};
export type BsLine = { label: string; cny: number; nzd?: number; note?: string };
export type Statements = {
  asOf: string; rate: number; rateDay: string;        // today's CNY per NZD, used for everything still in NZD
  income: { months: IncomeMonth[]; total: IncomeMonth };
  balance: { assets: BsLine[]; liabilities: BsLine[]; equity: BsLine[]; assetsTotal: number; liabilitiesTotal: number; equityTotal: number };
};

const r2 = (n: number) => Math.round(n * 100) / 100;
const blank = (month: string): IncomeMonth => ({ month, sales: 0, open: 0, revenue: 0, purchase: 0, air: 0, courier: 0, fee: 0, gp: 0,
  opex: 0, opexBy: {}, fx: 0, net: 0 });

export function statements(books: BooksReport, rows: SplitEntry[], split: SplitReport, rates: Rates): Statements | null {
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

  // 资产负债表, today. Each person's 分账 balance: below 0 they hold the business's money, above 0 it owes them.
  const exchanged = live.filter((e) => e.kind === "exchange");
  const outNzd = exchanged.reduce((t, e) => t + e.nzd, 0), inCny = exchanged.reduce((t, e) => t + (e.cny ?? 0), 0);
  const capital = split.people.reduce((t, p) => t + p.capital, 0);
  const holding = split.people.filter((p) => p.balance < 0);
  const nzdCash = Math.max(0, holding.reduce((t, p) => t - p.balance, 0) + capital - outNzd);
  const who = (p: Person) => PEOPLE[p];
  const assets: BsLine[] = [
    { label: "💵 纽币（还没换）", nzd: r2(nzdCash), cny: r2(nzdCash * rate),
      note: holding.length ? `在 ${holding.map((p) => who(p.who)).join("、")} 手上，按今天汇率` : "按今天汇率" },
    { label: "🇨🇳 人民币（换汇换来的）", cny: r2(inCny), note: exchanged.length ? `${exchanged.length} 笔换汇` : "还没记换汇" },
  ];
  const liabilities: BsLine[] = [
    ...split.people.filter((p) => p.balance > 0).map((p) => ({ label: `欠 ${p.name}（垫付）`, nzd: p.balance, cny: r2(p.balance * rate) })),
    ...(split.costs_unnamed > 0 ? [{ label: "⚠️ 没写明谁付的成本", nzd: split.costs_unnamed, cny: r2(split.costs_unnamed * rate),
      note: "以后补写明是谁付的，再分到人" }] : []),
  ];
  const assetsTotal = r2(assets.reduce((t, l) => t + l.cny, 0)), liabilitiesTotal = r2(liabilities.reduce((t, l) => t + l.cny, 0));
  const equityTotal = r2(assetsTotal - liabilitiesTotal);
  const unrealized = view.held.bookRate != null ? r2(nzdCash * (rate - view.held.bookRate)) : 0;
  const known = r2(capital * rate + total.net + unrealized);
  const equity: BsLine[] = [
    ...(capital ? [{ label: "出资", nzd: r2(capital), cny: r2(capital * rate) }] : []),
    { label: "累计净利润（利润表）", cny: total.net },
    { label: "💱 还没换的纽币的汇兑损益", cny: unrealized, note: "换了才算进利润" },
    { label: "❓ 待核对", cny: r2(equityTotal - known),
      note: `没算清的 ${total.open} 单、没写明谁付的成本、没记的换汇都在这里；补齐会变小` },
  ];
  return { asOf: books.asOf, rate, rateDay: view.rateDay, income: { months: list, total },
    balance: { assets, liabilities, equity, assetsTotal, liabilitiesTotal, equityTotal } };
}
