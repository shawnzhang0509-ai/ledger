"use client";

import { useEffect, useState } from "react";
import { AuthGate } from "@/components/auth-gate";
import { BooksReport, BookLine } from "@/lib/books";
import type { FxCar, Statements } from "@/lib/statements";
import { getStatusLabel } from "@/lib/labels";
import { ProductPhoto, photoFor } from "@/lib/product-photo";
import { RefreshCw } from "lucide-react";

// Each sale opened up: where the money went, which costs are still blank, what looks wrong.
// Same numbers the bots send as a card (`dt orders card`). Fix values on the 订单 page.
const SPLIT = [["purchase", "进货", "bg-indigo-400"], ["air", "空运", "bg-violet-400"], ["courier", "快递", "bg-cyan-500"],
  ["fee", "Trade Me", "bg-slate-400"], ["gp", "毛利", "bg-emerald-500"]] as const;
const money = (n: number) => `${n < 0 ? "−" : ""}$${Math.abs(n).toFixed(2)}`;
const yuan = (n: number) => `${n < 0 ? "−" : ""}¥${Math.abs(n).toFixed(2)}`;
const tone = (n: number) => (n < 0 ? "text-rose-600" : n > 0 ? "text-emerald-700" : "");

export default function BooksPage() {
  return (
    <AuthGate>
      <BooksContent />
    </AuthGate>
  );
}

function BooksContent() {
  const [b, setB] = useState<BooksReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [products, setProducts] = useState<ProductPhoto[]>([]);
  useEffect(() => { fetch("/api/products").then((r) => (r.ok ? r.json() : [])).then(setProducts).catch(() => {}); }, []);
  const load = () => {
    setError(null);
    fetch("/api/orders/report")
      .then(async (r) => (r.ok ? setB(await r.json()) : setError(`读取失败（${r.status}）`)))
      .catch(() => setError("无法连接服务器"));
  };
  useEffect(load, []);
  // the 报表 (lib/statements.ts) for each car's 汇兑损益 and the yuan months, so this page and the 利润表 agree
  const [st, setSt] = useState<Statements | null>(null);
  useEffect(() => { fetch("/api/orders/statements").then((r) => (r.ok ? r.json() : null)).then(setSt).catch(() => {}); }, []);
  const fxOf = new Map<string, FxCar>((st?.fxCars.rows ?? []).map((x): [string, FxCar] => [x.id, x]));

  if (error) return <div className="p-8 text-red-700">{error}</div>;
  if (!b) return <div className="p-8 text-slate-500">加载中…</div>;
  const t = b.totals;
  const flagged = b.lines.filter((l) => l.flags.length);

  return (
    <div className="min-h-screen bg-slate-50">
      <div className="max-w-7xl mx-auto p-4 lg:p-8 space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-bold text-slate-900">账本</h1>
            <p className="text-slate-500 text-sm mt-1">每单的钱花在哪 · 缺哪些成本 · 哪些数看着不对</p>
          </div>
          <div className="flex flex-wrap items-center gap-4 text-sm">
            <a href="/" className="text-slate-500 hover:text-slate-800">首页</a>
            <a href="/orders" className="text-slate-500 hover:text-slate-800">订单</a>
            <a href="/stock" className="text-slate-500 hover:text-slate-800">库存</a>
            <a href="/split" className="text-slate-500 hover:text-slate-800">分账</a>
            <a href="/report" className="text-slate-500 hover:text-slate-800">报表</a>
            <a href="/ops" className="text-slate-500 hover:text-slate-800">运营看板</a>
            <button onClick={load} className="flex items-center gap-1 text-slate-500 hover:text-slate-800"><RefreshCw className="w-4 h-4" />刷新</button>
          </div>
        </div>

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <Kpi label="销售额（含运费）" value={money(t.revenue)} />
          <Kpi label={`已算清的毛利（${t.complete}/${t.orders} 单）`} value={t.complete ? money(t.completeGp) : "—"} tone={t.completeGp < 0 ? "red" : "green"} />
          <Kpi label="毛利率（算清的单）" value={t.marginPct == null ? "—" : `${t.marginPct}%`} />
          <Kpi label="缺成本" value={`${t.orders - t.complete} 单`} tone={t.orders - t.complete ? "amber" : "green"} />
        </div>

        <Box title="费用组成（成本齐全的单，占销售额）">
          {t.split ? (
            <>
              <div className="flex h-6 rounded overflow-hidden">
                {SPLIT.map(([k, , cls]) => <div key={k} className={cls} style={{ width: `${Math.max(0, t.split![k])}%` }} />)}
              </div>
              <div className="flex flex-wrap gap-x-5 gap-y-1 mt-3 text-sm text-slate-600">
                {SPLIT.map(([k, label, cls]) => (
                  <span key={k} className="flex items-center gap-1.5"><span className={`w-3 h-3 rounded-sm ${cls}`} />{label} {Math.round(t.split![k])}%</span>
                ))}
              </div>
            </>
          ) : (
            <p className="text-amber-700 text-sm">还没有成本齐全的单，算不出费用组成。补上进货价、汇率、空运费、快递成本就有了。</p>
          )}
        </Box>

        {flagged.length > 0 && (
          <Box title={`需要核对（${flagged.reduce((n, l) => n + l.flags.length, 0)} 条）`} tone="amber">
            <ul className="space-y-2 text-sm">
              {flagged.map((l) => (
                <li key={l.orderId}>
                  <span className="font-medium text-slate-800">{l.model || l.orderId}</span>
                  <span className="text-slate-400"> · {l.orderId}</span>
                  <ul className="list-disc ml-5 text-slate-700">{l.flags.map((f) => <li key={f}>{f}</li>)}</ul>
                </li>
              ))}
            </ul>
            <p className="text-xs text-slate-500 mt-3">机器人不会改已经填的数，请在「订单」页修改。</p>
          </Box>
        )}

        <Box title="逐单明细" id="lines">
          <div className="overflow-x-auto -mx-4 px-4">
            <table className="w-full text-sm whitespace-nowrap">
              <thead>
                <tr className="text-left text-slate-500 border-b">
                  {["日期", "车型", "状态", "售价", "运费收入", "进货 ¥", "汇率", "进货", "空运", "快递", "Trade Me", "毛利", "💱 汇兑 ¥"].map((h) => <th key={h} className="py-2 pr-4 font-medium">{h}</th>)}
                </tr>
              </thead>
              <tbody>
                {b.lines.map((l) => <Row key={l.orderId} l={l} photo={photoFor(products, l.model)} fx={fxOf.get(l.orderId)} />)}
              </tbody>
              {st && <FxFoot st={st} />}
            </table>
          </div>
          <p className="text-xs text-slate-500 mt-3">毛利 = 售价 + 运费收入 − 进货 − 空运 − 快递 − Trade Me 费。空格 = 还没填；缺成本的单不算进上面的毛利。</p>
          {st && (
            <p className="text-xs text-slate-500 mt-1">💱 汇兑：每台车收进的纽币按卖车那天的汇率记账。还在手上的（先进先出，最近卖的车）按 {st.rateDay.slice(5)} 的 spot {st.rate} 重估，是<b>未实现</b>；
              已经花掉或换掉的 {money(st.fxCars.spentNzd)}{st.fxCars.spentRate ? `，平均换得 ${st.fxCars.spentRate}` : ""}，是<b>已实现</b>。合计等于利润表的汇兑损益。</p>
          )}
        </Box>

        <Box title="按月（净利润 = 算清的毛利 − 运营费用）">
          <div className="overflow-x-auto -mx-4 px-4">
          <table className="w-full text-sm whitespace-nowrap">
            <thead><tr className="text-left text-slate-500 border-b">{["月份", "单数", "销售额", "算清的单", "算清的毛利", "运营费用", "净利润"].map((h) => <th key={h} className="py-2 pr-4 font-medium">{h}</th>)}</tr></thead>
            <tbody>
              {b.months.map((m) => (
                <tr key={m.month} className="border-b last:border-0">
                  <td className="py-2 pr-4">{m.month}</td><td className="pr-4">{m.orders}</td><td className="pr-4">{money(m.revenue)}</td>
                  <td className="pr-4">{m.complete}/{m.orders}</td><td className="pr-4">{m.complete ? money(m.completeGp) : "—"}</td>
                  <td className="pr-4" title={Object.entries(m.opexBy).map(([k, v]) => `${k} ${money(v)}`).join("、")}>
                    {m.opex == null ? "—" : m.opex ? <span className="text-rose-600">{money(-m.opex)}</span> : "$0.00"}
                    {Object.keys(m.opexBy).length > 0 && <span className="block text-xs text-slate-500">{Object.entries(m.opexBy).map(([k, v]) => `${k} ${money(v)}`).join(" · ")}</span>}</td>
                  <td className={`pr-4 font-semibold ${m.net != null && m.net < 0 ? "text-rose-600" : "text-emerald-700"}`}>{m.net == null ? "—" : money(m.net)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          </div>
          <p className="text-xs text-slate-500 mt-3">运营费用 = 分账里记的 AI、服务器、软件、广告、其他垫付（大模型、百炼、服务器账单都在这里）。截图发给机器人就能记。</p>
        </Box>

        {b.cny && <Yuan v={b.cny} st={st} />}
      </div>
    </div>
  );
}

// 人民币本位 (lib/fx.ts): each sale at its own day's rate, each 换汇 at what it really fetched, the difference 汇兑损益.
function Yuan({ v, st }: { v: NonNullable<BooksReport["cny"]>; st: Statements | null }) {
  // 汇兑损益 as the 报表 has it (lib/statements.ts: 已实现 and 未实现, the NZD re-valued each Monday and Thursday): in
  // each month's 汇兑 and 净利润, so the two agree
  const by = Object.fromEntries((st?.income.months ?? []).map((m) => [m.month, m.fx + m.fxHeld]));
  const extra = (month: string, fx: number) => (st ? (by[month] ?? 0) - fx : 0);
  const held = st && { nzd: st.held.nzd, fx: st.held.fx, rate: st.rate, day: st.rateDay, realized: st.income.total.fx };
  return (
    <Box title="🇨🇳 人民币本位（净利润 = 车的利润 − 运营费用 + 汇兑损益）" id="fx">
      <div className="overflow-x-auto -mx-4 px-4">
        <table className="w-full text-sm whitespace-nowrap">
          <thead><tr className="text-left text-slate-500 border-b">{["月份", "🚗 车的利润", "运营费用", "💱 汇兑损益", "净利润"].map((x) => <th key={x} className="py-2 pr-4 font-medium">{x}</th>)}</tr></thead>
          <tbody>
            {v.months.map((m) => (
              <tr key={m.month} className="border-b last:border-0">
                <td className="py-2 pr-4">{m.month}</td>
                <td className="pr-4">{yuan(m.gp)}</td>
                <td className="pr-4">{m.opex ? <span className="text-rose-600">{yuan(-m.opex)}</span> : "¥0.00"}</td>
                <td className={`pr-4 ${tone(m.fx + extra(m.month, m.fx))}`}>{m.fx + extra(m.month, m.fx) ? yuan(m.fx + extra(m.month, m.fx)) : "—"}</td>
                <td className={`pr-4 font-semibold ${m.net + extra(m.month, m.fx) < 0 ? "text-rose-600" : "text-emerald-700"}`}>{yuan(m.net + extra(m.month, m.fx))}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {held && (
        <p className="mt-3 text-sm">💱 还没换的纽币 {money(held.nzd)}，按 {held.day.slice(5)} 的 spot {held.rate} 重估（每周一、四），未实现汇兑损益 <span className={`font-medium ${tone(held.fx)}`}>{yuan(held.fx)}</span>；花掉或换掉的已实现 <span className={`font-medium ${tone(held.realized)}`}>{yuan(held.realized)}</span>。按月算进上面的汇兑，每台车的在「逐单明细」最后一列</p>
      )}
      <a href="/report" className="inline-block mt-4 text-sm text-blue-700 hover:underline">📊 完整的利润表和资产负债表（人民币）→</a>
      {v.exchanges.length > 0 && (
        <ul className="mt-4 text-sm divide-y divide-slate-100">
          {v.exchanges.map((x) => (
            <li key={x.id} className="py-2 flex flex-wrap gap-x-4">
              <span className="text-slate-500 w-24">{x.day}</span>
              <span>{money(x.nzd)} → {yuan(x.cny)}</span>
              <span className="text-slate-500">实际汇率 {x.rate} · 记账汇率 {x.bookRate}</span>
              <span className={`font-medium ${tone(x.fx)}`}>汇兑 {yuan(x.fx)}</span>
            </li>
          ))}
        </ul>
      )}
      <p className="text-xs text-slate-500 mt-3">车的利润：卖车那天的汇率折成人民币，进货按实际付的人民币。换汇：截图发给机器人，或在「分账」页记一笔「换汇」。纽币账不动，报税照用。</p>
    </Box>
  );
}

function Row({ l, photo, fx }: { l: BookLine; photo: string; fx?: FxCar }) {
  const cost = (v: number, label: string) =>
    l.missing.includes(label) ? <span className="text-amber-600">缺</span> : money(v);
  return (
    <tr className={`border-b last:border-0 ${l.flags.length ? "bg-amber-50" : ""}`}>
      <td className="py-2 pr-4 text-slate-500">{l.dateSold}</td>
      <td className="pr-4 max-w-[320px] truncate" title={l.orderId}>
        {photo ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={photo} alt="" loading="lazy" className="inline-block w-16 h-12 object-cover rounded-md bg-slate-200 mr-2 align-middle" />
        ) : <span className="inline-block w-16 h-12 rounded-md bg-slate-200 mr-2 align-middle" />}
        {l.model || l.orderId}
        {l.stockId && <a href={`/stock#${l.stockId}`} className="ml-2 text-xs text-blue-700 hover:underline">{l.returned ? "已退回库存" : "来自库存"}</a>}
      </td>
      <td className="pr-4">{getStatusLabel(l.status)}</td>
      <td className="pr-4">{money(l.price)}</td>
      <td className="pr-4">{money(l.shipping)}</td>
      <td className="pr-4">{l.cny ? `¥${l.cny}` : "—"}</td>
      <td className="pr-4">{l.rate || "—"}</td>
      <td className="pr-4">{l.missing.includes("进货价") || l.missing.includes("汇率") ? <span className="text-amber-600">缺</span> : money(l.purchase)}</td>
      <td className="pr-4">{cost(l.air, "空运费")}</td>
      <td className="pr-4">{l.airDoor && !l.courier ? <span className="text-slate-500">空运门到门</span> : cost(l.courier, "快递成本")}</td>
      <td className="pr-4">{money(l.fee)}</td>
      <td className={`pr-4 font-medium ${!l.complete ? "text-slate-400" : l.gp < 0 ? "text-red-600" : "text-emerald-700"}`}>
        {l.complete ? money(l.gp) : "未算清"}
      </td>
      <td className="pr-4">
        {fx && (fx.realized || fx.unrealized) ? (
          <span title={`收进 ${money(fx.nzd)} · 记账汇率 ${fx.rate}${fx.held ? ` · 还在手上 ${money(fx.held)}` : ""}`}>
            <span className={`font-medium ${tone(fx.realized + fx.unrealized)}`}>{yuan(fx.realized + fx.unrealized)}</span>
            <span className="block text-xs text-slate-500">{fx.held ? `未实现 ${yuan(fx.unrealized)}` : "已实现"}{fx.held && fx.realized ? ` · 已实现 ${yuan(fx.realized)}` : ""}</span>
          </span>
        ) : <span className="text-slate-400">—</span>}
      </td>
    </tr>
  );
}

function Kpi({ label, value, tone }: { label: string; value: string; tone?: "red" | "green" | "amber" }) {
  const color = tone === "red" ? "text-red-600" : tone === "green" ? "text-emerald-600" : tone === "amber" ? "text-amber-600" : "text-slate-900";
  return (
    <div className="bg-white p-4 rounded-xl shadow-sm border border-slate-200">
      <div className="text-sm text-slate-500 mb-2">{label}</div>
      <div className={`text-2xl font-bold ${color}`}>{value}</div>
    </div>
  );
}

function Box({ title, tone, children, id }: { title: string; tone?: "amber"; children: React.ReactNode; id?: string }) {
  return (
    <section id={id} className={`scroll-mt-4 p-4 rounded-xl shadow-sm border ${tone === "amber" ? "bg-amber-50/60 border-amber-200" : "bg-white border-slate-200"}`}>
      <h2 className="font-semibold text-slate-800 mb-3">{title}</h2>
      {children}
    </section>
  );
}

/** 汇兑 合计: every car (and 出资) adds up to the 利润表's 已实现 + 未实现; a difference shows, never hidden. */
function FxFoot({ st }: { st: Statements }) {
  const cars = st.fxCars.rows.filter((x) => !x.id.startsWith("capital:"));
  const capital = st.fxCars.rows.filter((x) => x.id.startsWith("capital:"));
  const sum = (xs: FxCar[]) => xs.reduce((t, x) => t + x.realized + x.unrealized, 0);
  const pl = st.income.total.fx + st.income.total.fxHeld, rest = pl - sum(cars) - sum(capital);
  const line = (label: string, v: number, cls = "") => (
    <tr className={`border-t ${cls}`}><td colSpan={12} className="py-2 pr-4 text-right text-slate-600">{label}</td>
      <td className={`pr-4 font-medium ${tone(v)}`}>{yuan(v)}</td></tr>
  );
  return (
    <tfoot>
      {line("各车汇兑合计", sum(cars))}
      {capital.length > 0 && line("出资的纽币", sum(capital))}
      {Math.abs(rest) >= 0.05 && line("其他（尾差）", rest)}
      {line(`= 利润表汇兑损益（已实现 ${yuan(st.income.total.fx)} + 未实现 ${yuan(st.income.total.fxHeld)}）`, pl, "font-semibold")}
    </tfoot>
  );
}
