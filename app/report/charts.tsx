"use client";

import type { BsLine, IncomeMonth, Statements } from "@/lib/statements";

// The 报表 as pictures (owner 2026-12-07: 我要资产负债表和利润表的可视化): where each yuan of a period's sales went
// (瀑布), how each month did, and what the business has against what it owes. Plain SVG and divs, no chart library.

const short = (n: number) => {
  const a = Math.abs(n), s = n < 0 ? "−" : "";
  return a >= 10000 ? `${s}¥${(a / 10000).toFixed(1)}万` : `${s}¥${Math.round(a).toLocaleString("zh-CN")}`;
};
const C = { in: "#3b82f6", cost: "#f43f5e", total: "#10b981", loss: "#e11d48", grid: "#e2e8f0", ink: "#334155", sub: "#94a3b8" };

/** 收入 → each cost down → 毛利 → 运营费用 → 汇兑 → 净利润. Each bar opens the rows behind it (owner 2026-12-07: 我点瀑布的
 *  那个收入，就可以跳到账本页): the sales on /books, the bills on /split, this page's 利润表 for the totals. */
export function Waterfall({ m }: { m: IncomeMonth }) {
  type Step = { label: string; v: number; total?: boolean; href: string };
  const sales = "/books#lines";
  const steps: Step[] = [
    { label: "收入", v: m.revenue, total: true, href: sales }, { label: "进货", v: -m.purchase, href: sales }, { label: "空运", v: -m.air, href: sales },
    { label: "快递", v: -m.courier, href: sales }, { label: "Trade Me", v: -m.fee, href: sales }, { label: "毛利", v: m.gp, total: true, href: sales },
    { label: "运营费用", v: -m.opex, href: "/split" },
    ...(m.writeoff ? [{ label: "存货减记", v: -m.writeoff, href: "/stock" }] : []),
    { label: "汇兑", v: m.fx + m.fxHeld, href: "/books#lines" },
    { label: "净利润", v: m.net, total: true, href: "#income" },
  ];
  const W = 720, H = 260, top = 24, bottom = 40, colW = W / steps.length, barW = colW * 0.62;
  let run = 0;
  const bars = steps.map((st) => {
    const from = st.total ? 0 : run, to = st.total ? st.v : run + st.v;
    run = to;
    return { ...st, from, to };
  });
  const hi = Math.max(1, ...bars.map((b) => Math.max(b.from, b.to))), lo = Math.min(0, ...bars.map((b) => Math.min(b.from, b.to)));
  const y = (v: number) => top + ((hi - v) / (hi - lo)) * (H - top - bottom);
  if (!m.revenue && !m.opex && !m.writeoff) return <p className="text-sm text-slate-500 py-8 text-center">这个时期还没有算清的单和费用</p>;
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-auto" role="img" aria-label="利润瀑布图">
      <line x1={0} x2={W} y1={y(0)} y2={y(0)} stroke={C.grid} />
      {bars.map((b, i) => {
        const x = i * colW + (colW - barW) / 2, y1 = y(Math.max(b.from, b.to)), h = Math.max(1, Math.abs(y(b.from) - y(b.to)));
        const fill = b.total ? (b.v < 0 ? C.loss : i === 0 ? C.in : C.total) : b.v < 0 ? C.cost : C.total;
        const next = bars[i + 1];
        return (
          <a key={b.label} href={b.href} className="cursor-pointer hover:opacity-80" aria-label={`${b.label} 明细`}>
            <rect x={i * colW} y={0} width={colW} height={H} fill="transparent" />
            {next && !next.total && <line x1={x + barW} x2={x + colW} y1={y(b.to)} y2={y(b.to)} stroke={C.sub} strokeDasharray="3 3" />}
            <rect x={x} y={y1} width={barW} height={h} rx={4} fill={fill} opacity={b.v ? 1 : 0.25} />
            <text x={x + barW / 2} y={y1 - 6} textAnchor="middle" fontSize={13} fontWeight={b.total ? 700 : 500} fill={C.ink}>
              {b.v ? short(b.v) : "—"}
            </text>
            <text x={x + barW / 2} y={H - 14} textAnchor="middle" fontSize={13} fill={b.total ? C.ink : C.sub} fontWeight={b.total ? 600 : 400}>{b.label}</text>
          </a>
        );
      })}
    </svg>
  );
}

/** Each month: 毛利 (light) behind 净利润 (solid), red below the line when a month lost money. */
export function MonthBars({ months, pick, on }: { months: IncomeMonth[]; pick: string; on: (m: string) => void }) {
  const list = months.slice(0, 12).reverse();
  if (!list.length) return null;
  const W = 720, H = 200, top = 22, bottom = 34, colW = W / Math.max(list.length, 6), barW = Math.min(44, colW * 0.6);
  const hi = Math.max(1, ...list.map((m) => Math.max(m.gp, m.net))), lo = Math.min(0, ...list.map((m) => Math.min(m.gp, m.net)));
  const y = (v: number) => top + ((hi - v) / (hi - lo)) * (H - top - bottom);
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-auto" role="img" aria-label="每月净利润">
      <line x1={0} x2={W} y1={y(0)} y2={y(0)} stroke={C.grid} />
      {list.map((m, i) => {
        const x = i * colW + (colW - barW) / 2, sel = m.month === pick;
        const bar = (v: number, fill: string, op: number, w: number) => (
          <rect x={x + (barW - w) / 2} y={Math.min(y(v), y(0))} width={w} height={Math.max(1, Math.abs(y(v) - y(0)))} rx={3} fill={fill} opacity={op} />
        );
        return (
          <g key={m.month} onClick={() => on(m.month)} className="cursor-pointer">
            <rect x={i * colW} y={0} width={colW} height={H} fill={sel ? "#f1f5f9" : "transparent"} />
            {bar(m.gp, C.total, 0.25, barW)}
            {bar(m.net, m.net < 0 ? C.loss : C.total, 1, barW * 0.55)}
            <text x={x + barW / 2} y={m.net < 0 ? y(Math.max(0, m.gp)) - 6 : y(Math.max(m.gp, m.net)) - 6} textAnchor="middle" fontSize={12}
              fontWeight={600} fill={m.net < 0 ? C.loss : C.ink}>{short(m.net)}</text>
            <text x={x + barW / 2} y={H - 10} textAnchor="middle" fontSize={12} fill={sel ? C.ink : C.sub} fontWeight={sel ? 700 : 400}>
              {m.month.slice(5)}月{m.open ? "*" : ""}
            </text>
          </g>
        );
      })}
    </svg>
  );
}

const ASSET = ["#3b82f6", "#0ea5e9", "#f59e0b", "#fbbf24"], OWE = ["#f43f5e", "#fb7185", "#fda4af"], OWN = ["#10b981", "#34d399", "#6ee7b7", "#a7f3d0", "#d1fae5"];

/** 资产 | 负债 + 净资产 as two stacked columns of the same height, and where the 净资产 came from beside them. */
export function BalanceBars({ b }: { b: Statements["balance"] }) {
  const max = Math.max(1, b.assetsTotal, b.liabilitiesTotal + Math.max(0, b.equityTotal));
  // the same thing keeps its colour whatever else is there: money blue, cars amber
  const segs = (lines: BsLine[], colors: string[]) => lines.map((l, i) => ({ l, color: colors[i % colors.length] })).filter((x) => x.l.cny > 0);
  const assets = segs(b.assets, ASSET), owe = segs(b.liabilities, OWE);
  const own = b.equity.map((l, i) => ({ l, color: l.cny < 0 ? "#fecdd3" : OWN[i % OWN.length] }));
  const Col = ({ title, total, parts }: { title: string; total: number; parts: { l: BsLine; color: string; h?: number }[] }) => (
    <div className="flex flex-col items-center gap-2 w-28 sm:w-36 shrink-0">
      <div className="text-sm font-semibold text-slate-700">{title}</div>
      <div className="w-full h-64 flex flex-col-reverse rounded-lg overflow-hidden bg-slate-100">
        {parts.map(({ l, color, h }) => (
          <div key={l.label} title={`${l.label} ${short(l.cny)}`} style={{ height: `${((h ?? l.cny) / max) * 100}%`, background: color }}
            className="flex items-center justify-center text-[11px] text-white font-medium overflow-hidden px-1 text-center leading-tight">
            {(h ?? l.cny) / max > 0.09 ? short(h ?? l.cny) : ""}
          </div>
        ))}
      </div>
      <div className="text-base font-bold text-slate-900">{short(total)}</div>
    </div>
  );
  const net = b.equityTotal;
  return (
    <div className="flex flex-col lg:flex-row gap-6 lg:items-start">
      <div className="flex gap-4 sm:gap-6 justify-center">
        <Col title="资产" total={b.assetsTotal} parts={assets} />
        <div className="self-center text-2xl text-slate-400 pt-6">=</div>
        <Col title="负债 + 净资产" total={b.liabilitiesTotal + net}
          parts={[...owe, ...(net > 0 ? [{ l: { label: "净资产", cny: net }, color: C.total }] : [])]} />
      </div>
      <div className="flex-1 grid sm:grid-cols-2 lg:grid-cols-1 gap-4 text-sm">
        <Legend title="资产有什么" items={assets} />
        <Legend title="欠谁的" items={owe} empty="不欠谁" />
        <Legend title={`净资产 ${short(net)} 从哪来`} items={own} signed />
      </div>
    </div>
  );
}

function Legend({ title, items, empty, signed }: { title: string; items: { l: BsLine; color: string }[]; empty?: string; signed?: boolean }) {
  const max = Math.max(1, ...items.map((x) => Math.abs(x.l.cny)));
  return (
    <div>
      <div className="font-semibold text-slate-700 mb-1.5">{title}</div>
      {!items.length && <div className="text-slate-500">{empty}</div>}
      <ul className="space-y-1.5">
        {items.map(({ l, color }) => (
          <li key={l.label}>
            <div className="flex justify-between gap-3">
              <span className="flex items-center gap-1.5 min-w-0"><span className="w-2.5 h-2.5 rounded-sm shrink-0" style={{ background: color }} /><span className="truncate">{l.label}</span></span>
              <span className={`font-medium shrink-0 ${l.cny < 0 ? "text-rose-600" : "text-slate-800"}`}>{short(l.cny)}</span>
            </div>
            {signed && (
              <div className="h-1.5 mt-1 rounded-full bg-slate-100 overflow-hidden">
                <div className="h-full rounded-full" style={{ width: `${(Math.abs(l.cny) / max) * 100}%`, background: l.cny < 0 ? C.loss : color }} />
              </div>
            )}
            {l.note && <div className="text-xs text-slate-500 truncate">{l.note}</div>}
          </li>
        ))}
      </ul>
    </div>
  );
}
