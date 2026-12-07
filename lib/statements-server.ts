import { loadBooksWith } from "@/lib/books-server";
import { splitReport } from "@/lib/split";
import { statements } from "@/lib/statements";

// 报表 in yuan (lib/statements.ts) for /report, its card and brain's tiles. null when the rates or the 分账 records can't be read.
export async function loadStatements() {
  const { books, bills, rates, stock } = await loadBooksWith();
  if (!bills || !rates) return null;
  const lines = books.lines.filter((l) => l.status !== "Cancelled");
  const split = splitReport(bills, lines.reduce((t, l) => t + l.price + l.shipping - l.fee, 0),
    lines.reduce((t, l) => t + l.purchase + l.air + l.courier, 0));
  return statements(books, bills, split, rates, stock);
}
