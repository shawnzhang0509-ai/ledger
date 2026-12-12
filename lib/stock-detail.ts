import { STOCK_LABELS, type StockLine, type StockReport } from "@/lib/stock";

// 库存 as a brain report card (owner 2026-12-12: 图片卡更不上了，都要改成交互式样的程序): the same numbers as the /stock
// picture (`dt stock card`), the cars as lists in the card, each opening its row on /stock. Fits brain's limits: ≤ 8
// numbers, ≤ 3 lists of ≤ 30 rows, row label ≤ 60, value ≤ 20, line ≤ 60, note ≤ 80, links https.

const money = (n: number) => `${n < 0 ? "−" : ""}$${Math.abs(n).toLocaleString("en-NZ", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const cut = (s: string | null | undefined, n: number) => (s ?? "").slice(0, n);
type Row = { label: string; value?: string; sub?: string; flag?: boolean; link?: string };

export function stockCard(s: StockReport, origin: string) {
  const t = s.totals;
  const at = (i: StockLine) => `${origin}/stock#${encodeURIComponent(i.id)}`;
  const row = (i: StockLine): Row => {
    const r: Row = { label: cut(i.model || i.ref || i.id, 60) || "—", value: cut(money(i.landedCost), 20), link: at(i) };
    const sub = [STOCK_LABELS[i.status], i.location, i.days != null ? `${i.days} 天` : "", i.missing.length ? `缺 ${i.missing.join("、")}` : ""]
      .filter(Boolean).join(" · ");
    if (sub) r.sub = cut(sub, 60);
    if (i.flags.length || i.missing.length) r.flag = true;
    return r;
  };
  const unsold = s.items.filter((i) => i.status !== "Sold");
  const here = unsold.filter((i) => i.status !== "InTransit"), coming = unsold.filter((i) => i.status === "InTransit");
  const flagged = s.flags.slice(0, 30).map((f): Row => ({ label: cut(f.model, 60) || "—", sub: cut(f.flag, 60), flag: true,
    link: `${origin}/stock#${encodeURIComponent(f.id)}` }));
  const lists = [
    { label: `在库 · 已上架 ${here.length} 台`, note: here.length > 30 ? "列前 30 台" : "", rows: here.slice(0, 30).map(row) },
    ...(coming.length ? [{ label: `在途 ${coming.length} 台`, note: "", rows: coming.slice(0, 30).map(row) }] : []),
    ...(flagged.length ? [{ label: `要核对 ${s.flags.length} 条`, note: "点一行去改", rows: flagged }] : []),
  ].map((l) => ({ label: cut(l.label, 30), ...(l.note ? { note: l.note } : {}), rows: l.rows }));
  return {
    title: "Driftae 库存",
    text: cut(`在库 ${t.inStock} 台，落地成本 ${money(t.stockCost)}；已上架 ${t.listed} 台，本月卖出 ${t.soldThisMonth} 台`, 200),
    confidence: s.flags.length ? { level: "medium" as const, note: cut(`${s.flags.length} 条要核对`, 80) } : { level: "high" as const },
    metrics: [
      { label: "在库台数", value: t.inStock, unit: "台", good: "none" as const },
      { label: "在库成本（落地）", value: Math.round(t.stockCost * 100) / 100, unit: "$", good: "none" as const },
      { label: "已上架", value: t.listed, unit: "台", good: "up" as const },
      { label: "本月售出", value: t.soldThisMonth, unit: "台", good: "up" as const },
    ],
    lists,
    link: `${origin}/stock`,
  };
}
