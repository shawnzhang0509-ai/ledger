import type { BookLine, Month } from "@/lib/books";
import { isOpex, type SplitEntry } from "@/lib/split";

// 人民币本位 (owner 2026-12-07: 我们迟早要把钱换成人民币继续买货): the books seen in CNY. Each sale counts at its own day's
// rate (车的利润); a 换汇 records what the NZD really fetched, and the difference from what that NZD was booked at is
// 汇兑损益. NZD still unchanged shows what it would fetch at today's rate. The NZD books stay as they are (tax).

export type Rates = Record<string, number>;   // day → CNY per NZD (ECB reference, weekdays)
export type CnyMonth = { month: string; gp: number; opex: number; fx: number; net: number };
export type FxLine = { id: string; day: string; nzd: number; cny: number; rate: number; bookRate: number; fx: number };
export type CnyView = {
  months: CnyMonth[];
  exchanges: FxLine[];
  held: { nzd: number; book: number; bookRate: number | null; todayRate: number; worth: number; unrealized: number };
  rateDay: string;           // the day today's rate is from
  sales: Record<string, { rate: number; gp: number | null }>;   // each sale: its rate, its profit in yuan (null until costs are in)
};

const r2 = (n: number) => Math.round(n * 100) / 100;
const r4 = (n: number) => Math.round(n * 10000) / 10000;

/** The rate on a day, or the last one before it (weekends, holidays); before the first, the first. */
export function rateOn(rates: Rates, days: string[], day: string): number {
  let lo = 0, hi = days.length - 1, at = 0;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (days[mid] <= day) { at = mid; lo = mid + 1; } else hi = mid - 1;
  }
  return rates[days[at]];
}

/** Moving average: the NZD the business holds carries the CNY it was booked at; a 换汇 takes it out at that average. */
export function cnyView(lines: BookLine[], months: Month[], rows: SplitEntry[], rates: Rates): CnyView | null {
  const days = Object.keys(rates).sort();
  if (!days.length) return null;
  const at = (day: string) => rateOn(rates, days, day.slice(0, 10));
  const by = new Map<string, CnyMonth>();
  const month = (key: string) => {
    if (!by.has(key)) by.set(key, { month: key, gp: 0, opex: 0, fx: 0, net: 0 });
    return by.get(key)!;
  };
  for (const m of months) month(m.month);

  type Ev = { day: string; order: number; nzd: number; rate: number; ex?: SplitEntry };
  const evs: Ev[] = [];
  const sales: CnyView["sales"] = {};
  for (const l of lines) {
    if (!l.dateSold) continue;
    const rate = l.rate > 0 ? l.rate : at(l.dateSold);
    sales[l.orderId] = { rate, gp: null };
    if (l.complete) {   // 车的利润: the sale at its day's rate, the purchase as the yuan really paid
      const purchaseCny = l.cny > 0 ? l.cny : l.purchase * rate;
      const gp = (l.gp + l.purchase) * rate - purchaseCny;
      month(l.dateSold.slice(0, 7)).gp += gp;
      sales[l.orderId].gp = r2(gp);
    }
    // what stayed in NZD from this sale: the money in, less the costs paid in NZD
    if (!l.returned) evs.push({ day: l.dateSold, order: 0, nzd: l.price + l.shipping - l.fee - l.air - l.courier, rate });
  }
  for (const e of rows.filter(isOpex)) {
    const m = month(e.day.slice(0, 7));
    if (e.cny != null) m.opex += e.cny;                  // paid in yuan: no NZD spent
    else {
      const rate = at(e.day);
      m.opex += e.nzd * rate;
      evs.push({ day: e.day, order: 0, nzd: -e.nzd, rate });
    }
  }
  for (const e of rows) if (!e.voided && e.kind === "exchange" && e.cny) evs.push({ day: e.day, order: 1, nzd: -e.nzd, rate: 0, ex: e });
  evs.sort((a, b) => a.day.localeCompare(b.day) || a.order - b.order);

  // 换汇 pays back a partner's yuan 垫付 (owner 12-13: 囤货啥的算是欠闪正的，现在换汇是算还给她…真正的汇兑损益用的当时
  // 囤货的汇率和换汇汇率的差异): the yuan they put in is owed at the rate it was booked at; a 换汇 by them settles it
  // first in first out, and the 汇兑 is that rate against the 换汇's. What it changes beyond that: the NZD's average.
  const owed = new Map<string, { cny: number; rate: number }[]>();
  for (const e of rows.filter((e) => !e.voided && e.kind === "advance" && e.cny && e.nzd > 0).sort((a, b) => a.day.localeCompare(b.day)))
    (owed.get(e.who) ?? owed.set(e.who, []).get(e.who)!).push({ cny: e.cny!, rate: e.cny! / e.nzd });
  let nzd = 0, book = 0;
  const exchanges: FxLine[] = [];
  for (const ev of evs) {
    if (!ev.ex) { nzd += ev.nzd; book += ev.nzd * ev.rate; continue; }
    const out = ev.ex.nzd, cny = ev.ex.cny!, real = cny / out;
    const avg = nzd > 0 && book > 0 ? book / nzd : at(ev.day);   // nothing booked yet: that day's rate
    let paid = 0, cost = 0;                                       // NZD that went to the 垫付, and its booked yuan
    for (const o of owed.get(ev.ex.who) ?? []) {
      if (paid >= out - 0.005) break;
      const take = Math.min(o.cny, (out - paid) * real);
      if (take <= 0) continue;
      o.cny -= take; paid += take / real; cost += (take / real) * o.rate;
    }
    const bookRate = (cost + (out - paid) * avg) / out;
    const fx = cny - out * bookRate;
    month(ev.day.slice(0, 7)).fx += fx;
    exchanges.push({ id: ev.ex.id, day: ev.day, nzd: out, cny, rate: r4(cny / out), bookRate: r4(bookRate), fx: r2(fx) });
    nzd -= out; book -= out * avg;
  }

  const rateDay = days[days.length - 1], todayRate = rates[rateDay];
  const held = nzd > 0.005
    ? { nzd: r2(nzd), book: r2(book), bookRate: r4(book / nzd), todayRate, worth: r2(nzd * todayRate), unrealized: r2(nzd * todayRate - book) }
    : { nzd: 0, book: 0, bookRate: null, todayRate, worth: 0, unrealized: 0 };
  const list = Array.from(by.values()).map((m) => {
    const gp = r2(m.gp), opex = r2(m.opex), fx = r2(m.fx);
    return { month: m.month, gp, opex, fx, net: r2(gp - opex + fx) };
  }).sort((a, b) => b.month.localeCompare(a.month));
  return { months: list, exchanges: exchanges.reverse(), held, rateDay, sales };
}
