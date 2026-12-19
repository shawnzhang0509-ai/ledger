import type { BookLine } from "@/lib/books";
import { OPEX_CATEGORIES, PEOPLE, type Person, type SplitEntry } from "@/lib/split";
import type { Statements } from "@/lib/statements";

// The 报表's eight numbers, each with the rows behind it (owner 2026-12-07: 点开的卡片可以继续点开看详情，比如收入就可以
// 看收入的详情; then: ledger 里面的和 brain 聊天里面的差不多). One source for both: /report draws them as tiles, and the
// bots post the same as a brain report card (`dt orders statements --brain`), so the two can't disagree. Fits brain's
// limits: ≤ 8 numbers, ≤ 30 rows, row label ≤ 60, value ≤ 20, line ≤ 60, photo https ≤ 300, note ≤ 80; no empty text.

export type DetailRow = { label: string; value?: string; sub?: string; flag?: boolean; image?: string };
export type DetailMetric = { label: string; value: number; unit: "¥"; good: "up" | "none"; detail: { rows: DetailRow[]; note?: string } };
export type StatementsCard = {
  title: string; text: string; period?: string; confidence: { level: "high" | "medium"; note?: string };
  metrics: DetailMetric[]; chart: CardChart | null; charts?: CardChart[]; link?: string;
};
// brain's report chart (its docs/design.md): bars or a waterfall, each bar opening its rows
type CardDetail = { rows: DetailRow[]; note?: string };
type CardChart = { label: string; points: number[]; labels: string[]; unit?: string; kind?: "bars" | "waterfall"; totals?: boolean[];
  details?: (CardDetail | null)[]; picks?: boolean; name?: string; views?: { name: string; points: number[]; details?: (CardDetail | null)[] }[] };

const yuan = (n: number) => `${n < 0 ? "−" : ""}¥${Math.round(Math.abs(n)).toLocaleString("en-US")}`;
const cut = (s: string | null | undefined, n: number) => (s ?? "").slice(0, n);
const month = (m: string) => `${Number(m.slice(5))}月`;

function row(label: string, value?: string, sub?: string, flag?: boolean, image?: string | null): DetailRow {
  const r: DetailRow = { label: cut(label, 60) || "—" };
  if (value) r.value = cut(value, 20);
  if (sub) r.sub = cut(sub, 60);
  if (flag) r.flag = true;
  if (image && image.startsWith("https://") && image.length <= 300) r.image = image;
  return r;
}

export function statementsCard(st: Statements, lines: BookLine[], entries: SplitEntry[], photo: (model: string) => string | null): StatementsCard {
  const t = st.income.total, months = st.income.months, b = st.balance;
  const rateOf = (l: BookLine) => (l.rate > 0 ? l.rate : st.rate);
  const sales = lines.filter((l) => l.complete && l.dateSold).sort((a, c) => c.dateSold.localeCompare(a.dateSold)).slice(0, 30);

  const revenue = sales.map((l) => row(l.model || l.orderId, yuan((l.price + l.shipping) * rateOf(l)),
    `${l.dateSold.slice(5, 10)} · 售价 $${l.price} + 运费 $${l.shipping} · 汇率 ${rateOf(l)}`, false, photo(l.model)));
  const gp = sales.map((l) => {
    const r = rateOf(l), buy = l.cny > 0 ? l.cny : l.purchase * r, g = (l.gp + l.purchase) * r - buy;
    return row(l.model || l.orderId, yuan(g), `进货 ${yuan(buy)} · 空运 ${yuan(l.air * r)} · 快递 ${yuan(l.courier * r)} · Trade Me ${yuan(l.fee * r)}`,
      g < 0, photo(l.model));
  });
  const billRows = (key: string | null) => entries.filter((e) => !e.voided && e.kind === "advance" && OPEX_CATEGORIES.includes(e.category ?? "")
    && (!key || e.day.slice(0, 7) === key)).sort((a, c) => c.day.localeCompare(a.day)).slice(0, 30)
    .map((e) => row(e.what || e.category!, `−${e.cny != null ? `¥${Math.round(e.cny).toLocaleString("en-US")}` : `$${e.nzd.toFixed(2)}`}`,
      `${e.day.slice(5)} · ${e.category} · ${PEOPLE[e.who as Person] ?? e.who}付`));
  const bills = entries.filter((e) => !e.voided && e.kind === "advance" && OPEX_CATEGORIES.includes(e.category ?? ""))
    .sort((a, c) => c.day.localeCompare(a.day)).slice(0, 30)
    .map((e) => row(e.what || e.category!, `−${e.cny != null ? `¥${Math.round(e.cny).toLocaleString("en-US")}` : `$${e.nzd.toFixed(2)}`}`,
      `${e.day.slice(5)} · ${e.category} · ${PEOPLE[e.who as Person] ?? e.who}付`));
  const net = months.slice(0, 30).map((m) => row(month(m.month), yuan(m.net),
    `毛利 ${yuan(m.gp)} − 运营 ${yuan(m.opex)}${m.writeoff ? ` − 减记 ${yuan(m.writeoff)}` : ""}${m.fx + m.fxHeld ? ` + 汇兑 ${yuan(m.fx + m.fxHeld)}` : ""}${m.open ? ` · ${m.open} 单没算清` : ""}`, m.net < 0));
  const now = months[0];
  const thisMonth = now ? [
    ...([["收入", now.revenue], ["进货", -now.purchase], ["空运", -now.air], ["快递", -now.courier], ["Trade Me", -now.fee], ["毛利", now.gp]] as const)
      .map(([k, v]) => row(k, yuan(v))),
    ...Object.entries(now.opexBy).map(([k, v]) => row(`运营费用 · ${k}`, yuan(-v))),
    ...(now.writeoff ? [row("存货减记（送人 / 报废）", yuan(-now.writeoff))] : []),
    ...(now.fx ? [row("已实现汇兑损益", yuan(now.fx), "换汇：实际到账 − 记账")] : []),
    ...(now.fxHeld ? [row("未实现汇兑损益", yuan(now.fxHeld), `NZ$${st.held.nzd.toFixed(2)} 按 ${st.rateDay.slice(5)} spot ${st.rate} 重估`)] : []),
  ] : [];
  const side = (ls: Statements["balance"]["assets"], flag: (label: string, v: number) => boolean = () => false) =>
    ls.map((l) => row(l.label, yuan(l.cny), l.note || (l.nzd ? `NZ$${l.nzd.toFixed(2)}` : undefined), flag(l.label, l.cny)));
  const odd = b.equity.find((l) => l.label.includes("待核对"))?.cny ?? 0;
  const metric = (label: string, value: number, rows: DetailRow[], note: string, good: "up" | "none" = "up"): DetailMetric =>
    ({ label: cut(label, 30), value: Math.round(value * 100) / 100, unit: "¥", good, detail: { rows, note: cut(note, 80) } });
  const metrics = [
    metric("收入", t.revenue, revenue, `算清的 ${t.sales} 单，卖车那天的汇率；没算清的 ${t.open} 单不在内`),
    metric("毛利", t.gp, gp, "收入 − 进货 − 空运 − 快递 − Trade Me 费，每单"),
    metric("运营费用", t.opex, bills, "AI、服务器、软件、广告、其他：分账里记的每张账单", "none"),
    metric("累计净利润", t.net, net, "每个月：毛利 − 运营费用 − 存货减记 + 已实现 + 未实现汇兑损益（每周一、四重估）"),
    ...(now ? [metric(`本月净利润（${month(now.month)}）`, now.net, thisMonth,
      `${now.sales} 单算清${now.open ? `，${now.open} 单没算清不在内` : ""}`)] : []),
    metric("资产", b.assetsTotal, side(b.assets), "纽币按今天汇率，其他按发生那天", "none"),
    metric("负债", b.liabilitiesTotal, side(b.liabilities), "欠合伙人的垫付", "none"),
    metric("净资产", b.equityTotal, side(b.equity, (label, v) => label.includes("待核对") && Math.abs(v) >= 100), "资产 − 负债 = 下面几项加起来"),
  ].slice(0, 8);
  // the 利润表 as a waterfall whose bars open their rows (owner 12-07: 这个没法点啊), and each month's bar its 利润表 and
  // its bills and sales (另外也没办法看每个月的账单)
  const cost = (label: string, f: (l: BookLine) => number, from = sales) => from.filter((l) => f(l)).map((l) =>
    row(l.model || l.orderId, yuan(-f(l) * rateOf(l)), `${l.dateSold.slice(5, 10)} · ${label} $${f(l).toFixed(2)} × ${rateOf(l)}`, false, photo(l.model)));
  const fxRows = st.fxCars.rows.filter((x) => x.realized || x.unrealized).slice(0, 30).map((x) => row(x.label, yuan(x.realized + x.unrealized),
    `${x.day.slice(5)} 卖 · 记账 ${x.rate}${x.held ? ` · 手上 $${x.held.toFixed(2)} 未实现 ${yuan(x.unrealized)}` : " · 已实现"}`, x.realized + x.unrealized < 0));
  // 存货减记: each car given away or scrapped (owner 12-19: 报表里面也要单独体现这个)
  const woRows = (key: string | null) => st.writeoffs.filter((w) => !key || w.day.startsWith(key)).map((w) =>
    row(`📉 ${w.label}`, yuan(-w.cny), `${w.day.slice(5)} 减记${w.why ? ` · ${w.why}` : ""} · 到岸成本 NZ$${w.nzd.toFixed(2)}`, true, photo(w.label)));
  const wo = t.writeoff !== 0;   // the bar shows only once something was written off
  const step = (rows: DetailRow[], note: string) => ({ rows: rows.length ? rows.slice(0, 30) : [row("没有")], note: cut(note, 80) });
  const monthRows = (m: (typeof months)[number]) => {
    const inMonth = (d: string) => d.slice(0, 7) === m.month;
    return [
      ...([["收入", m.revenue], ["进货", -m.purchase], ["空运", -m.air], ["快递", -m.courier], ["Trade Me", -m.fee], ["毛利", m.gp]] as const)
        .filter(([, v]) => v).map(([k, v]) => row(k, yuan(v))),
      ...entries.filter((e) => !e.voided && e.kind === "advance" && OPEX_CATEGORIES.includes(e.category ?? "") && inMonth(e.day))
        .sort((a, c) => a.day.localeCompare(c.day))
        .map((e) => row(`🧾 ${e.what || e.category}`, `−${e.cny != null ? `¥${Math.round(e.cny).toLocaleString("en-US")}` : `$${e.nzd.toFixed(2)}`}`,
          `${e.day.slice(5)} · ${e.category} · ${PEOPLE[e.who as Person] ?? e.who}付`)),
      ...(m.opex ? [row("运营费用合计", yuan(-m.opex))] : []),
      ...woRows(m.month),
      ...(m.fx ? [row("已实现汇兑损益", yuan(m.fx))] : []),
      ...(m.fxHeld ? [row("未实现汇兑损益", yuan(m.fxHeld), "每周一、四按 spot 重估")] : []),
      row("净利润", yuan(m.net), m.open ? `${m.open} 单没算清，不在内` : undefined, m.net < 0),
      ...lines.filter((l) => l.complete && l.dateSold && inMonth(l.dateSold)).map((l) =>
        row(`🚗 ${l.model || l.orderId}`, yuan((l.price + l.shipping) * rateOf(l)), l.dateSold.slice(5, 10), false, photo(l.model))),
    ].slice(0, 30);
  };
  // one period's waterfall: 累计, or a month (owner 12-07: 每个月为啥不能有原生的利润瀑布图呢)
  const POINTS = (m: (typeof months)[number]) =>
    [m.revenue, -m.purchase, -m.air, -m.courier, -m.fee, m.gp, -m.opex, ...(wo ? [-m.writeoff] : []), m.fx + m.fxHeld, m.net].map((v) => Math.round(v * 100) / 100);
  const inMonth = (key: string | null) => (d: string) => !key || d.slice(0, 7) === key;
  const stepsFor = (key: string | null, m: (typeof months)[number]): CardDetail[] => {
    const isIn = inMonth(key), sold = sales.filter((l) => isIn(l.dateSold));
    const pick = (rows: DetailRow[], ls: BookLine[]) => rows.filter((_, k) => ls.includes(sales[k]));
    const forSold = (f: (l: BookLine) => DetailRow) => sold.map(f);
    const when = key ? month(key) : "累计";
    return [
      step(pick(revenue, sold), `${when}：算清的每一单，卖车那天的汇率`),
      step(forSold((l) => row(l.model || l.orderId, yuan(-(l.cny > 0 ? l.cny : l.purchase * rateOf(l))),
        `${l.dateSold.slice(5, 10)} · ${l.cny > 0 ? "实际付的人民币" : `$${l.purchase} × ${rateOf(l)}`}`, false, photo(l.model))), `${when}：每一单的进货`),
      step(cost("空运", (l) => l.air, sold), `${when}：每一单的空运`),
      step(cost("快递", (l) => l.courier, sold), `${when}：每一单的快递`),
      step(cost("Trade Me", (l) => l.fee, sold), `${when}：每一单的 Trade Me 费`),
      step(pick(gp, sold), `${when}：每一单的毛利`),
      step(billRows(key), `${when}：分账里记的每张账单`),
      ...(wo ? [step(woRows(key), `${when}：送人 / 报废的车，成本记成损失`)] : []),
      key ? step([...(m.fx ? [row("已实现汇兑损益", yuan(m.fx), "花掉或换掉的纽币")] : []),
        ...(m.fxHeld ? [row("未实现汇兑损益", yuan(m.fxHeld), "手上的纽币，每周一、四按 spot 重估")] : [])], `${when}的汇兑损益`)
        : step(fxRows, `已实现 ${yuan(t.fx)} + 未实现 ${yuan(t.fxHeld)}，每台车（先进先出）`),
      key ? step(monthRows(m), `${when}：利润表、每张账单、每台算清的车`) : step(net, "每个月：毛利 − 运营费用 + 汇兑损益"),
    ];
  };
  const fall: CardChart = {
    label: "利润表", unit: "¥", kind: "waterfall", name: "累计",
    points: POINTS(t), labels: ["收入", "进货", "空运", "快递", "Trade Me", "毛利", "运营费用", ...(wo ? ["存货减记"] : []), "汇兑", "净利润"],
    totals: [true, false, false, false, false, true, false, ...(wo ? [false] : []), false, true],
    details: stepsFor(null, t),
    views: months.slice(0, 12).map((m) => ({ name: month(m.month), points: POINTS(m), details: stepsFor(m.month, m) })),
  };

  const chron = months.slice(0, 12).reverse();
  return {
    title: "Driftae 报表 · 人民币",
    text: cut(`累计净利润 ${yuan(t.net)}，净资产 ${yuan(b.equityTotal)}${t.open ? `；${t.open} 单还没算清` : ""}`, 200),
    ...(chron.length ? { period: `${chron[0].month} ~ ${chron[chron.length - 1].month}` } : {}),
    confidence: Math.abs(odd) >= 100 ? { level: "medium", note: `待核对 ${yuan(odd)}` } : { level: "high" },
    metrics,
    chart: fall,
    ...(chron.length ? { charts: [{ label: "每月净利润", unit: "¥", picks: true, points: chron.map((m) => Math.round(m.net * 100) / 100), labels: chron.map((m) => month(m.month)),
      details: chron.map((m) => ({ rows: monthRows(m), note: cut(`${month(m.month)}：利润表、每张账单、每台算清的车`, 80) })) }] } : {}),
  };
}
