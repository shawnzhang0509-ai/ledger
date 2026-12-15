import { getKvClient } from "@/lib/kv";
import { Order, normalizeOrderInput } from "@/lib/data";
import { booksReport, withOpex } from "@/lib/books";
import { loadSplitEntries } from "@/lib/split-db";
import { cnyView } from "@/lib/fx";
import { cnyPerNzdSince } from "@/lib/market-server";
import { withRates } from "@/lib/stock-server";
import { STOCK_KEY, StockItem, normalizeStock, stockReport } from "@/lib/stock";

const ORDERS_KEY = "diecast:orders";

// a car with yuan but no rate gets the rate of its day, saved (lib/stock-server.ts)
export async function loadStock() {
  const { items, changed } = await withRates(((await getKvClient().get<StockItem[]>(STOCK_KEY)) || []).map(normalizeStock));
  if (changed) await getKvClient().set(STOCK_KEY, items);
  return items;
}

export async function loadBooks() {
  return (await loadBooksWith()).books;
}

/** The books, the 分账 records they read (null when that database is down) and the daily rates (null when unreachable). */
export async function loadBooksWith() {
  const [orders, stock, bills] = await Promise.all([getKvClient().get<Order[]>(ORDERS_KEY), loadStock(),
    loadSplitEntries().catch(() => null)]);   // the books still open when the 分账 database doesn't
  const report = withOpex(booksReport((orders || []).map((o) => normalizeOrderInput(o)), new Date(), stock), bills);
  const first = [...report.lines.map((l) => l.dateSold), ...(bills ?? []).map((e) => e.day)].filter(Boolean).sort()[0];
  const rates = first && bills ? await cnyPerNzdSince(first) : null;   // without the 分账 records there are no 换汇 to count
  return { books: { ...report, cny: rates ? cnyView(report.lines, report.months, bills!, rates) : null }, bills, rates, stock };
}

export async function loadStockReport() {
  return stockReport(await loadStock());
}
