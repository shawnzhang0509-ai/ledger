import { getKvClient } from "@/lib/kv";
import { Order, normalizeOrderInput } from "@/lib/data";
import { booksReport, withOpex } from "@/lib/books";
import { loadSplitEntries } from "@/lib/split-db";
import { STOCK_KEY, StockItem, normalizeStock, stockReport } from "@/lib/stock";

const ORDERS_KEY = "diecast:orders";

export async function loadStock() {
  return ((await getKvClient().get<StockItem[]>(STOCK_KEY)) || []).map(normalizeStock);
}

export async function loadBooks() {
  const [orders, stock, bills] = await Promise.all([getKvClient().get<Order[]>(ORDERS_KEY), loadStock(),
    loadSplitEntries().catch(() => null)]);   // the books still open when the 分账 database doesn't
  return withOpex(booksReport((orders || []).map((o) => normalizeOrderInput(o)), new Date(), stock), bills);
}

export async function loadStockReport() {
  return stockReport(await loadStock());
}
