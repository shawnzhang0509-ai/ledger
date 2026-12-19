import type { BookLine, BooksReport } from "@/lib/books";
import { cnyView, type Rates } from "@/lib/fx";
import { OPEX_CATEGORIES, SALES_ACCOUNT, STOCK_BUY, SUPPLIER, type SplitEntry, type SplitReport } from "@/lib/split";
import { isUnsold, type StockItem } from "@/lib/stock";

// 报表 (owner 2026-12-07: 要出整体的按照人民币为计价基础的利润表和资产负债表). Dropshipping: a car is bought in yuan only
// after it sold, so there is no stock on the balance sheet; what the business has is money — NZD from Trade Me in
// someone's account, yuan from a 换汇, and the odd car bought ahead (囤货) — and what it owes is the partners' 垫付.
// Sales still missing a cost have their own line; whatever doesn't add up shows as 待核对, never hidden.

export type IncomeMonth = {
  month: string; sales: number; open: number;        // sales with every cost in / still missing a cost (left out)
  revenue: number; purchase: number; air: number; courier: number; fee: number; gp: number;
  opex: number; opexBy: Record<string, number>; fx: number; net: number;
  writeoff: number; // 存货减记: cars given away or scrapped, their cost a loss of the month they left (its own line, owner 12-19)
  fxHeld: number;   // 未实现汇兑损益: the NZD still held, re-valued at the spot rate twice a week (each Monday and Thursday,
                    // owner 2026-12-07: 汇率每周取两次 spot rate 就行了); each month the change since the last month's
};
export type BsLine = { label: string; cny: number; nzd?: number; note?: string };
/** One car's NZD (or a partner's 出资) in the business's NZD, first in first out: what is still held carries 未实现
 *  汇兑损益 at the last re-valuation's spot; what was spent or changed has realised its 汇兑损益, at the rate all the
 *  spent NZD averaged. The rows add up to the 利润表's 已实现 and 未实现. */
export type FxCar = { id: string; label: string; day: string; nzd: number; rate: number; held: number; realized: number; unrealized: number };
export type WriteOff = { id: string; label: string; day: string; cny: number; nzd: number; why: string };
export type Statements = {
  writeoffs: WriteOff[];                              // each car written off, newest first
  asOf: string; rate: number; rateDay: string;        // the last re-valuation's spot rate (Mon / Thu), for everything still in NZD
  held: { nzd: number; fx: number };                  // the NZD not yet changed, and its 未实现汇兑损益 so far
  fxCars: { rows: FxCar[]; spentNzd: number; spentRate: number | null; other: { realized: number; unrealized: number } };
  income: { months: IncomeMonth[]; total: IncomeMonth };
  balance: { assets: BsLine[]; liabilities: BsLine[]; equity: BsLine[]; assetsTotal: number; liabilitiesTotal: number; equityTotal: number };
};

const r2 = (n: number) => Math.round(n * 100) / 100;
const yuanS = (n: number) => `${n < 0 ? "−" : ""}¥${Math.abs(n).toFixed(2)}`;
const blank = (month: string): IncomeMonth => ({ month, sales: 0, open: 0, revenue: 0, purchase: 0, air: 0, courier: 0, fee: 0, gp: 0,
  opex: 0, opexBy: {}, fx: 0, fxHeld: 0, net: 0, writeoff: 0 });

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
  const carRate = (i: StockItem) => (i.exchangeRate > 0 ? i.exchangeRate : rate);
  const carCny = (i: StockItem) => (i.purchaseCostCny > 0 ? i.purchaseCostCny + (i.airFreight + i.courierCost) * carRate(i) : i.landedCost * carRate(i));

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
  // 存货减记 (a car given away or scrapped): its cost is a loss in the month it left, on its own line below 运营费用
  // (owner 12-19: 报表里面也要单独体现这个)
  const writeoffs: WriteOff[] = [];
  for (const i of stock) {
    if (i.status !== "WrittenOff") continue;
    const day = (i.soldAt || i.updatedAt || today).slice(0, 10), v = carCny(i);
    at(day.slice(0, 7)).writeoff += v;
    const why = i.notes.match(/written off, loss \$[\d.]+\] (.*?)(?= \[bot |$)/)?.[1] ?? "";
    writeoffs.push({ id: i.id, label: i.model || i.id, day, cny: r2(v), nzd: r2(i.landedCost), why });
  }
  writeoffs.sort((a, b) => b.day.localeCompare(a.day));
  for (const v of view.months) if (v.fx) at(v.month).fx += v.fx;
  const total = blank("累计");
  const list = Array.from(months.values()).map((m) => {
    const out: IncomeMonth = { ...m, revenue: r2(m.revenue), purchase: r2(m.purchase), air: r2(m.air), courier: r2(m.courier), fee: r2(m.fee),
      opex: r2(m.opex), writeoff: r2(m.writeoff), fx: r2(m.fx), opexBy: Object.fromEntries(Object.entries(m.opexBy).map(([k, v]) => [k, r2(v)])), gp: 0, net: 0 };
    out.gp = r2(out.revenue - out.purchase - out.air - out.courier - out.fee);
    out.net = r2(out.gp - out.opex - out.writeoff + out.fx);
    for (const k of ["sales", "open", "revenue", "purchase", "air", "courier", "fee", "gp", "opex", "writeoff", "fx", "net"] as const) total[k] = r2(total[k] + out[k]);
    for (const [k, v] of Object.entries(out.opexBy)) total.opexBy[k] = r2((total.opexBy[k] ?? 0) + v);
    return out;
  }).sort((a, b) => b.month.localeCompare(a.month));

  // 资产负债表, today. Everything at the rate of the day it happened (yuan is the base); only the NZD still held is
  // re-valued, at the last Monday's or Thursday's spot, and the difference is 未实现汇兑损益. Each person's 分账 balance: below 0 they hold
  // the business's money, above 0 it owes them.
  const hist = (e: SplitEntry) => e.cny ?? e.nzd * rateOn(e.day);
  const lineRate = (l: BookLine) => (l.rate > 0 ? l.rate : rateOn((l.dateSold || books.asOf).slice(0, 10)));
  // 会计 (owner 12-13: 她手上的纽币要换成人民币，计入流动资产): each person's pocket, two currencies kept apart. NZD of
  // the business in their hands (Trade Me money in, NZD they paid out, NZD passed on, a 换汇's NZD) is 流动资产 at the
  // spot; NZD they paid beyond it is owed back. Yuan they paid for the business (垫付, a yuan 转账) is owed to them, and a
  // 换汇 pays it back (owner 12-13: 换汇是算还给她); yuan beyond what is owed is the business's, in their hands.
  const names = new Map(split.people.map((p) => [p.who as string, p.name] as const));
  const cashAt = (upTo: string | null) => {
    const ls = upTo ? books.lines.filter((l) => l.dateSold && l.dateSold.slice(0, 10) <= upTo) : books.lines;
    const rs = upTo ? live.filter((e) => e.day <= upTo) : live;
    const pockets = new Map<string, { who: string; name: string; nzd: number; book: number; cny: number }>();
    const pk = (who: string) => pockets.get(who) ?? pockets.set(who, { who, name: names.get(who) ?? who, nzd: 0, book: 0, cny: 0 }).get(who)!;
    const sales = pk(SALES_ACCOUNT);
    sales.nzd += ls.reduce((t, l) => t + l.price + l.shipping - l.fee, 0);
    sales.book += ls.reduce((t, l) => t + (l.price + l.shipping - l.fee) * lineRate(l), 0);
    const nzdMove = (who: string, nzd: number, book: number) => { const p = pk(who); p.nzd += nzd; p.book += book; };
    const bookRate = new Map(view.exchanges.map((x) => [x.id, x.bookRate] as const));
    for (const e of rs) {
      if (e.kind === "capital") nzdMove(e.who, e.nzd, hist(e));
      else if (e.kind === "advance") { if (e.cny != null) pk(e.who).cny += e.cny; else nzdMove(e.who, -e.nzd, -hist(e)); }
      else if (e.kind === "transfer" && e.to) {
        if (e.cny != null) { pk(e.who).cny += e.cny; if (e.to !== SUPPLIER) pk(e.to).cny -= e.cny; }
        else { nzdMove(e.who, -e.nzd, -hist(e)); if (e.to !== SUPPLIER) nzdMove(e.to, e.nzd, hist(e)); }
      } else if (e.kind === "exchange" && e.cny) {
        nzdMove(e.who, -e.nzd, -e.nzd * (bookRate.get(e.id) ?? rateOn(e.day)));
        pk(e.who).cny -= e.cny;
      }
    }
    const people = Array.from(pockets.values());
    const holding = people.filter((p) => p.nzd > 0.005);
    const capitalRows = rs.filter((e) => e.kind === "capital");
    const capital = capitalRows.reduce((t, e) => t + e.nzd, 0), capitalCny = capitalRows.reduce((t, e) => t + hist(e), 0);
    return { people, holding, capital, capitalCny,
      nzd: holding.reduce((t, p) => t + p.nzd, 0), book: holding.reduce((t, p) => t + p.book, 0) };   // what that NZD was booked at
  };
  const now = cashAt(null);
  const { people, holding, capital, capitalCny } = now, nzdCash = now.nzd, cashBook = now.book;
  const unsold = stock.filter(isUnsold);
  const stockCars = unsold.reduce((t, i) => t + carCny(i), 0);
  // 资产负债表 (owner 12-13: 5000本质是个现金资产和现金负债，囤货囤了多少，再转成存货资产…股东欠款不同的不就行了):
  // money paid Stella for cars is 预付 until she has bought that much; what she bought is 存货 until sold, then cost
  const paidSupplier = live.filter((e) => (e.kind === "advance" && ["进货", STOCK_BUY].includes(e.category ?? ""))
    || (e.kind === "transfer" && e.to === SUPPLIER)).reduce((t, e) => t + hist(e), 0);
  const carsBought = books.lines.reduce((t, l) => t + (l.cny > 0 ? l.cny : l.purchase * lineRate(l)), 0)
    + stock.filter((i) => i.status !== "Sold").reduce((t, i) => t + (i.purchaseCostCny > 0 ? i.purchaseCostCny : (i.landedCost - i.airFreight - i.courierCost) * carRate(i)), 0);
  const supplier = r2(paidSupplier - carsBought), supplierName = names.get(SUPPLIER) ?? SUPPLIER;
  // 运费 / 快递 in the books nobody has written down as paid
  const freightNamed = live.filter((e) => e.kind === "advance" && ["运费", "快递"].includes(e.category ?? "")).reduce((t, e) => t + e.nzd, 0);
  const freightOpen = r2(books.lines.reduce((t, l) => t + l.air + l.courier, 0) - freightNamed);
  const partners = people.filter((p) => p.who !== SUPPLIER).map((p) => ({ ...p,
    owed: Math.max(0, p.cny) + (p.nzd < -0.005 ? -p.book : 0) })).filter((p) => p.owed > 0.005);
  const who = (ps: { name: string }[]) => ps.map((p) => p.name).join("、");
  const yuanWith = people.filter((p) => p.who !== SUPPLIER && p.cny < -0.005);
  const assets: BsLine[] = [
    { label: "💵 现金：纽币", nzd: r2(nzdCash), cny: r2(nzdCash * rate),
      note: `${holding.length ? `在 ${who(holding)} 手上，` : ""}按 ${rateDay.slice(5)} 的 spot ${rate}（每周一、四重估）` },
    ...(yuanWith.length ? [{ label: "🇨🇳 现金：人民币", cny: r2(-yuanWith.reduce((t, p) => t + p.cny, 0)), note: `在 ${who(yuanWith)} 手上` }] : []),
    ...(supplier > 0 ? [{ label: `🏭 预付 ${supplierName} 货款`, cny: supplier,
      note: `付她 ¥${r2(paidSupplier)}，她已买车 ¥${r2(carsBought)}；以后买货从这里扣` }] : []),
    ...(unsold.length ? [{ label: `📦 存货（没卖的车 ${unsold.length} 台）`, cny: r2(stockCars), note: "库存页登记的，按成本（含运费）" }] : []),
  ];
  const liabilities: BsLine[] = [
    ...partners.map((p) => ({ label: `👤 股东往来：欠 ${p.name}`, cny: r2(p.owed),
      note: [p.cny > 0.005 ? `人民币 ¥${r2(p.cny)}（换汇先还这笔）` : "", p.nzd < -0.005 ? `纽币 ${r2(-p.nzd)}（按付钱那天的汇率）` : ""].filter(Boolean).join(" + ") })),
    ...(supplier < 0 ? [{ label: `🏭 应付 ${supplierName} 货款`, cny: -supplier,
      note: `她买车 ¥${r2(carsBought)}，付她 ¥${r2(paidSupplier)}` }] : []),
    ...(freightOpen > 0.005 ? [{ label: "⚠️ 运费没写明谁付的", nzd: freightOpen, cny: r2(freightOpen * rate),
      note: "账本里的空运 / 快递，分账里还没人记" }] : []),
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
  // FIFO (owner 2026-12-07: 每一个车…也应该有汇兑损益…加起来就和利润表的汇兑损益一样): the NZD held is the newest
  // cars' (and 出资's), each at the rate it was booked at; the rest of the moves (spent on costs, changed) realised
  const layersTo = (upTo: string | null) => [
    ...books.lines.map((l) => ({ id: l.orderId, label: l.model || l.orderId, day: (l.dateSold || today).slice(0, 10),
      nzd: l.price + l.shipping - l.fee, rate: lineRate(l) })),
    ...live.filter((e) => e.kind === "capital" && e.nzd > 0).map((e) => ({ id: `capital:${e.id}`, label: "出资", day: e.day,
      nzd: e.nzd, rate: hist(e) / e.nzd })),
  ].filter((x) => x.nzd > 0 && (!upTo || x.day <= upTo)).sort((a, b) => a.day.localeCompare(b.day) || a.id.localeCompare(b.id));
  const fifo = (upTo: string | null, held: number) => {
    let left = held;
    const out = layersTo(upTo).reverse().map((x) => { const h = Math.min(left, x.nzd); left -= h; return { ...x, held: h }; }).reverse();
    return { layers: out, book: out.reduce((t, x) => t + x.held * x.rate, 0) , extra: left };   // held beyond every layer: no rate, no 汇兑
  };
  const uFifo = (upTo: string | null, held: number, spot: number) => {
    const f = fifo(upTo, held);
    return r2((held - f.extra) * spot - f.book);
  };
  const unrealizedAll = r2(nzdCash * rate - cashBook);   // all the 汇兑 on the NZD so far, spent or held
  const unrealized = uFifo(null, nzdCash, rate);
  const thisMonth = today.slice(0, 7);
  const lastIn = new Map<string, string>();
  for (const d of revals) lastIn.set(d.slice(0, 7), d);
  // each month: 未实现 = the change in the held NZD's 汇兑 (FIFO); 已实现 also takes the 汇兑 the NZD spent that month
  // realised (all the 汇兑 so far, less what is still held)
  let beforeAll = 0, beforeHeld = 0;
  for (const month of Array.from(new Set(Array.from(lastIn.keys()).concat(thisMonth))).sort()) {
    let all = unrealizedAll, held = unrealized;
    if (month !== thisMonth) {
      const d = lastIn.get(month)!, c = cashAt(d), spot = rateOn(d);
      all = r2(c.nzd * spot - c.book);
      held = uFifo(d, c.nzd, spot);
    }
    const dHeld = r2(held - beforeHeld), dSpent = r2(all - beforeAll - dHeld);
    beforeAll = all; beforeHeld = held;
    if (!dHeld && !dSpent) continue;
    let m = list.find((x) => x.month === month);
    if (!m) { list.push(m = blank(month)); list.sort((a, b) => b.month.localeCompare(a.month)); }
    m.fxHeld = dHeld;
    m.fx = r2(m.fx + dSpent);
    m.net = r2(m.net + dHeld + dSpent);
    total.fxHeld = r2(total.fxHeld + dHeld);
    total.fx = r2(total.fx + dSpent);
    total.net = r2(total.net + dHeld + dSpent);
  }
  // each car's part: held → 未实现 at today's re-valuation; spent → 已实现 at the rate the spent NZD averaged
  const now0 = fifo(null, nzdCash);
  const spent = now0.layers.map((x) => x.nzd - x.held), spentNzd = spent.reduce((t, c) => t + c, 0);
  const spentRate = spentNzd > 0.005 ? (total.fx + now0.layers.reduce((t, x, i) => t + spent[i] * x.rate, 0)) / spentNzd : null;
  const fxRows: FxCar[] = now0.layers.map((x, i) => ({ id: x.id, label: x.label, day: x.day, nzd: r2(x.nzd), rate: Math.round(x.rate * 10000) / 10000,
    held: r2(x.held), unrealized: r2(x.held * (rate - x.rate)), realized: spentRate == null ? 0 : r2(spent[i] * (spentRate - x.rate)) }));
  const fxCars = { rows: fxRows.reverse(), spentNzd: r2(spentNzd), spentRate: spentRate == null ? null : Math.round(spentRate * 10000) / 10000,
    other: { realized: r2(total.fx - fxRows.reduce((t, x) => t + x.realized, 0)), unrealized: r2(total.fxHeld - fxRows.reduce((t, x) => t + x.unrealized, 0)) } };
  const known = r2(capitalCny + total.net + openCny);
  const equity: BsLine[] = [
    ...(capitalCny ? [{ label: "出资", nzd: r2(capital), cny: r2(capitalCny) }] : []),
    { label: "📈 累计净利润（利润表）", cny: total.net, ...(total.fx || total.fxHeld ? { note: `含汇兑损益 ${yuanS(total.fx + total.fxHeld)}（已实现 ${yuanS(total.fx)}，未实现 ${yuanS(total.fxHeld)}）` } : {}) },
    ...(open.length ? [{ label: `🧾 没算清的 ${open.length} 单`, cny: openCny, note: "钱收到了，成本还没填齐；填齐就进利润表" }] : []),
    { label: "❓ 待核对", cny: r2(equityTotal - known), note: "重复记的、没记的都在这里；对得上就是 0" },
  ];
  return { writeoffs, asOf: books.asOf, rate, rateDay, held: { nzd: r2(nzdCash), fx: unrealized }, fxCars, income: { months: list, total },
    balance: { assets, liabilities, equity, assetsTotal, liabilitiesTotal, equityTotal } };
}
