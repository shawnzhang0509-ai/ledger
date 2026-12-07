import { loadBooksWith } from "@/lib/books-server";
import { loadProducts } from "@/lib/market-server";
import { photoFor } from "@/lib/product-photo";
import { splitReport } from "@/lib/split";
import { statements } from "@/lib/statements";
import { statementsCard } from "@/lib/statements-detail";

async function load() {
  const { books, bills, rates, stock } = await loadBooksWith();
  if (!bills || !rates) return null;
  const lines = books.lines.filter((l) => l.status !== "Cancelled");
  const split = splitReport(bills, lines.reduce((t, l) => t + l.price + l.shipping - l.fee, 0),
    lines.reduce((t, l) => t + l.purchase + l.air + l.courier, 0));
  const st = statements(books, bills, split, rates, stock);
  return st && { st, books, bills };
}

// 报表 in yuan (lib/statements.ts) for /report, its card and brain's tiles. null when the rates or the 分账 records can't be read.
export async function loadStatements() {
  return (await load())?.st ?? null;
}

/** The 报表's eight numbers with the rows behind each (lib/statements-detail.ts): /report's tiles and the bots' brain card. */
export async function loadStatementsCard() {
  const [got, products] = await Promise.all([load(), loadProducts().catch(() => [])]);
  if (!got) return null;
  const photos = products.filter((p) => p.image).map((p) => ({ id: p.id, name: p.name, image: p.image! }));
  return statementsCard(got.st, got.books.lines, got.bills, (model) => photoFor(photos, model) || null);
}
