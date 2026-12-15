import type { BookLine, BooksReport } from "@/lib/books";
import type { DetailRow } from "@/lib/statements-detail";

// 账本 as a brain report card (owner 2026-12-07: 把「账本」也做成能点的卡片): the same numbers as the /books picture
// (`dt orders card`), each opening the sales behind it. In NZD, like /books; the yuan view is the 报表. Fits brain's
// limits: ≤ 8 numbers, ≤ 30 rows, row label ≤ 60, value ≤ 20, line ≤ 60, photo https ≤ 300, note ≤ 80; no empty text.

const money = (n: number) => `${n < 0 ? "−" : ""}$${Math.abs(n).toLocaleString("en-NZ", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const cut = (s: string | null | undefined, n: number) => (s ?? "").slice(0, n);
const r2 = (n: number) => Math.round(n * 100) / 100;

function row(label: string, value?: string, sub?: string, flag?: boolean, image?: string | null, link?: string): DetailRow {
  const r: DetailRow = { label: cut(label, 60) || "—" };
  if (value) r.value = cut(value, 20);
  if (sub) r.sub = cut(sub, 60);
  if (flag) r.flag = true;
  if (image && image.startsWith("https://") && image.length <= 300) r.image = image;
  if (link && link.length <= 300) (r as DetailRow & { link?: string }).link = link;   // brain opens it signed in
  return r;
}

export function booksCard(b: BooksReport, photo: (l: BookLine) => string | null, orderLink?: (l: BookLine) => string) {
  const t = b.totals, name = (l: BookLine) => l.model || l.orderId, day = (l: BookLine) => (l.dateSold || "").slice(5, 10) || "没日期";
  const sales = b.lines.slice(0, 30);
  const done = b.lines.filter((l) => l.complete);
  const open = b.lines.filter((l) => !l.complete && !l.returned);
  const flags = b.lines.flatMap((l) => l.flags.map((f) => ({ l, f })));
  const costs = (l: BookLine) => `进货 ${money(l.purchase)} · 空运 ${money(l.air)} · 快递 ${money(l.courier)} · Trade Me ${money(l.fee)}`;
  const metric = (label: string, value: number, unit: string, rows: DetailRow[], note: string, good: "up" | "none" = "up") =>
    ({ label: cut(label, 30), value: r2(value), unit, good, detail: { rows: rows.length ? rows : [row("没有")], note: cut(note, 80) } });
  const s = t.split;
  const metrics = [
    metric("销售额（含运费）", t.revenue, "$", sales.map((l) => row(name(l), money(l.price + l.shipping),
      `${day(l)} · 售价 ${money(l.price)} + 运费 ${money(l.shipping)}${l.returned ? " · 退回了" : ""}`, false, photo(l))),
      `${t.orders} 单，不含已取消${b.lines.length > 30 ? "；这里列最近 30 单" : ""}`),
    metric(`毛利（算清 ${t.complete}/${t.orders} 单）`, t.completeGp, "$", done.slice(0, 30).map((l) => row(name(l), money(l.gp),
      `${day(l)} · ${costs(l)}`, l.gp < 0, photo(l))), "售价 + 运费 − 进货 − 空运 − 快递 − Trade Me 费；缺成本的单不算"),
    ...(t.marginPct == null ? [] : [metric("毛利率（算清的单）", t.marginPct, "%", s ? ([["进货", s.purchase], ["空运", s.air], ["快递", s.courier],
      ["Trade Me", s.fee], ["毛利", s.gp]] as const).map(([k, v]) => row(k, `${v}%`, "占算清的单的销售额")) : [], "每 100 块销售额花到哪")]),
    metric("缺成本", open.length, "单", open.slice(0, 30).map((l) => row(name(l), `缺 ${l.missing.length} 项`, `${day(l)} · 缺 ${l.missing.join("、")}`, true, photo(l))),
      "补上进货价、汇率、空运费、快递成本，这单才算进毛利", "none"),
    metric("需要核对", flags.length, "条", flags.slice(0, 30).map(({ l, f }) => row(name(l), undefined, f, true, photo(l))),
      "在账本网页的订单里改", "none"),
    metric("Trade Me 费", t.fee, "$", b.lines.filter((l) => l.fee).slice(0, 30).map((l) => row(name(l), money(-l.fee), day(l), false, photo(l))),
      "成交费 + Ping 手续费", "none"),
  ];
  const chron = b.months.filter((m) => m.month !== "unknown").slice(0, 12).reverse();
  // the picture's table as lists in the card itself (owner 2026-12-15: 这个也能做成卡片么): with lists, brain shows the
  // card without the picture; each order its photo, what it sold for, the costs and its 毛利 (or what's missing)
  const each = (l: BookLine) => row(name(l), l.returned ? "退回" : l.complete ? `毛利 ${money(l.gp)}` : "缺成本",
    `${day(l)} · 卖 ${money(l.price + l.shipping)} · 进 ${l.purchase ? money(l.purchase) : "—"} · 空运 ${l.air ? money(l.air) : "—"}`,
    !l.returned && (!l.complete || l.gp < 0), photo(l), orderLink?.(l));
  const best = [...done].sort((a, b) => b.gp - a.gp).slice(0, 30);
  const lists = [
    { label: cut(`每一单（最近 ${sales.length} 单）`, 30), rows: sales.map(each) },
    ...(best.length ? [{ label: "毛利从高到低", rows: best.map(each) }] : []),
    ...(open.length ? [{ label: cut(`缺成本（${open.length} 单）`, 30), note: "补上就能算进毛利", rows: open.slice(0, 30).map((l) =>
      row(name(l), `缺 ${l.missing.length} 项`, `${day(l)} · 缺 ${l.missing.join("、")}`, true, photo(l), orderLink?.(l))) }] : []),
  ].slice(0, 3);
  return {
    lists,
    title: "Driftae 账本 · 纽币",
    text: cut(`${t.orders} 单，销售额 ${money(t.revenue)}；算清的 ${t.complete} 单毛利 ${money(t.completeGp)}${open.length ? `；${open.length} 单缺成本` : ""}`, 200),
    ...(chron.length ? { period: `${chron[0].month} ~ ${chron[chron.length - 1].month}` } : {}),
    confidence: open.length || flags.length
      ? { level: "medium" as const, note: cut([open.length && `${open.length} 单缺成本`, flags.length && `${flags.length} 条要核对`].filter(Boolean).join("，"), 80) }
      : { level: "high" as const },
    metrics,
    chart: chron.length ? { label: "每月销售额", points: chron.map((m) => m.revenue), labels: chron.map((m) => `${Number(m.month.slice(5))}月`) } : null,
  };
}
