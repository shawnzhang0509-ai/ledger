import { cnyPerNzdSince } from "@/lib/market-server";
import { rateOn } from "@/lib/fx";
import { StockItem, normalizeStock } from "@/lib/stock";

// A car entered in yuan only (the simple form, a screenshot) had no NZ$ cost (owner 2026-12-16: 我把图传给他的，但下面为啥
// 没有价格): the rate isn't asked for any more, so it is the ECB rate of the day the car was bought, filled in here.
// The screenshot reader also gave a year the picture didn't show (11-23 → 2023): a day years before the car was entered
// keeps its month and day in the year it was entered.
export async function withRates(items: StockItem[]): Promise<{ items: StockItem[]; changed: boolean }> {
  let changed = false;
  const fixed = items.map((i) => {
    const made = (i.createdAt || "").slice(0, 10);
    if (!i.acquiredAt || !made || Number(made.slice(0, 4)) - Number(i.acquiredAt.slice(0, 4)) < 2) return i;
    let day = made.slice(0, 4) + i.acquiredAt.slice(4);
    if (day > made) day = String(Number(made.slice(0, 4)) - 1) + i.acquiredAt.slice(4);
    changed = true;
    return normalizeStock({ ...i, acquiredAt: day });
  });
  const need = fixed.filter((i) => i.purchaseCostCny > 0 && !i.exchangeRate);
  if (!need.length) return { items: fixed, changed };
  const first = need.map((i) => i.acquiredAt || i.createdAt.slice(0, 10) || new Date().toISOString().slice(0, 10)).sort()[0];
  const since = new Date(Date.parse(first) - 10 * 86400000).toISOString().slice(0, 10);
  const rates = await cnyPerNzdSince(since);
  if (!rates) return { items: fixed, changed };
  const days = Object.keys(rates).sort();
  return {
    changed: true,
    items: fixed.map((i) => (i.purchaseCostCny > 0 && !i.exchangeRate
      ? normalizeStock({ ...i, exchangeRate: Math.round(rateOn(rates, days, i.acquiredAt || i.createdAt.slice(0, 10) || days[days.length - 1]) * 10000) / 10000 })
      : i)),
  };
}
