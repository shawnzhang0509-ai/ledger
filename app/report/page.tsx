"use client";

import { useEffect, useState } from "react";
import { AuthGate } from "@/components/auth-gate";
import type { BsLine, IncomeMonth, Statements } from "@/lib/statements";
import { RefreshCw } from "lucide-react";
import { BalanceBars, MonthBars, Waterfall } from "./charts";

// 报表 in yuan (lib/statements.ts): 利润表 by month and 资产负债表 today. The same numbers the bots send as a picture.
const yuan = (n: number) => `${n < 0 ? "−" : ""}¥${Math.abs(n).toLocaleString("zh-CN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const tone = (n: number) => (n < 0 ? "text-rose-600" : "");
const ROWS: [keyof IncomeMonth, string, -1 | 1 | 0][] = [
  ["revenue", "营业收入（售价 + 运费）", 1], ["purchase", "进货", -1], ["air", "空运", -1], ["courier", "快递", -1],
  ["fee", "Trade Me 费", -1], ["gp", "毛利", 0], ["opex", "运营费用", -1], ["fx", "汇兑损益（已换）", 1], ["net", "净利润", 0],
];

export default function ReportPage() {
  return (
    <AuthGate>
      <ReportContent />
    </AuthGate>
  );
}

function ReportContent() {
  const [s, setS] = useState<Statements | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [n, setN] = useState(4);
  const [period, setPeriod] = useState("累计");
  const [detail, setDetail] = useState(false);
  const load = () => {
    setError(null);
    fetch("/api/orders/statements")
      .then(async (r) => (r.ok ? setS(await r.json()) : setError(`读取失败（${r.status}）`)))
      .catch(() => setError("无法连接服务器"));
  };
  useEffect(load, []);
  if (error) return <div className="p-8 text-red-700">{error}</div>;
  if (!s) return <div className="p-8 text-slate-500">加载中…</div>;
  const cols = [s.income.total, ...s.income.months.slice(0, n)];
  const b = s.balance;

  return (
    <div className="min-h-screen bg-slate-50">
      <div className="max-w-6xl mx-auto p-4 lg:p-8 space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-bold text-slate-900">报表 · 人民币</h1>
            <p className="text-slate-500 text-sm mt-1">卖车按当天汇率 · 换汇按实际汇率 · 还没换的纽币按今天 {s.rate}（{s.rateDay}）</p>
          </div>
          <div className="flex flex-wrap items-center gap-4 text-sm">
            <a href="/books" className="text-slate-500 hover:text-slate-800">账本</a>
            <a href="/split" className="text-slate-500 hover:text-slate-800">分账</a>
            <button onClick={load} className="flex items-center gap-1 text-slate-500 hover:text-slate-800"><RefreshCw className="w-4 h-4" />刷新</button>
          </div>
        </div>

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <Kpi label="累计净利润" value={yuan(s.income.total.net)} />
          <Kpi label={`本月净利润（${s.income.months[0]?.month ?? "—"}）`} value={s.income.months[0] ? yuan(s.income.months[0].net) : "—"} />
          <Kpi label="资产" value={yuan(b.assetsTotal)} />
          <Kpi label="净资产（资产 − 负债）" value={yuan(b.equityTotal)} />
        </div>

        <section className="bg-white p-4 rounded-xl shadow-sm border border-slate-200">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
            <h2 className="font-semibold text-slate-800">📈 利润表 · 每 100 块收入去了哪</h2>
            <div className="flex flex-wrap gap-1.5 text-sm">
              {[s.income.total, ...s.income.months.slice(0, 5)].map((m) => (
                <button key={m.month} onClick={() => setPeriod(m.month)}
                  className={`px-3 py-1 rounded-full border ${period === m.month ? "bg-slate-900 text-white border-slate-900" : "border-slate-300 text-slate-600"}`}>
                  {m.month === "累计" ? "累计" : `${m.month.slice(5)}月`}
                </button>
              ))}
            </div>
          </div>
          <Waterfall m={[s.income.total, ...s.income.months].find((m) => m.month === period) ?? s.income.total} />
          <h3 className="text-sm font-semibold text-slate-600 mt-4">每月净利润（浅色 = 毛利，* = 有没算清的单，点一下看那个月）</h3>
          <MonthBars months={s.income.months} pick={period} on={setPeriod} />
          <button onClick={() => setDetail(!detail)} className="mt-2 text-sm text-blue-700">{detail ? "收起明细表" : "看明细表"}</button>
          {detail && (<>
          <div className="overflow-x-auto -mx-4 px-4 mt-2">
            <table className="w-full text-sm whitespace-nowrap">
              <thead>
                <tr className="text-left text-slate-500 border-b">
                  <th className="py-2 pr-4 font-medium" />
                  {cols.map((c) => <th key={c.month} className="py-2 pr-4 font-medium text-right">{c.month}</th>)}
                </tr>
              </thead>
              <tbody>
                <tr className="border-b text-slate-500">
                  <td className="py-2 pr-4">算清的单 / 没算清</td>
                  {cols.map((c) => <td key={c.month} className="pr-4 text-right">{c.sales} / <span className={c.open ? "text-amber-600" : ""}>{c.open}</span></td>)}
                </tr>
                {ROWS.map(([k, label, sign]) => (
                  <tr key={k} className={`border-b last:border-0 ${sign === 0 ? "font-semibold bg-slate-50" : ""}`}>
                    <td className="py-2 pr-4">{sign === -1 ? `− ${label}` : label}</td>
                    {cols.map((c) => {
                      const v = c[k] as number;
                      return (
                        <td key={c.month} className={`pr-4 text-right ${tone(sign === -1 ? -1 : v)}`}
                          title={k === "opex" ? Object.entries(c.opexBy).map(([x, y]) => `${x} ${yuan(y)}`).join("、") : undefined}>
                          {v ? yuan(v) : "—"}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {s.income.months.length > n && <button onClick={() => setN(n + 6)} className="mt-3 text-sm text-blue-700">看更早的月份</button>}
          </>)}
          <p className="text-xs text-slate-500 mt-3">只算成本填齐的单（没算清的在「账本」补）。进货按实际付的人民币；运营费用 = 分账里的 AI、服务器、软件、广告、其他。</p>
        </section>

        <section className="bg-white p-4 rounded-xl shadow-sm border border-slate-200">
          <h2 className="font-semibold text-slate-800 mb-4">⚖️ 资产负债表（今天）</h2>
          <BalanceBars b={b} />
          <details className="mt-4">
          <summary className="text-sm text-blue-700 cursor-pointer">看明细表</summary>
          <div className="grid lg:grid-cols-2 gap-6 mt-3">
            <Side title="资产" lines={b.assets} total={b.assetsTotal} />
            <div className="space-y-6">
              <Side title="负债" lines={b.liabilities} total={b.liabilitiesTotal} empty="不欠谁" />
              <Side title="所有者权益" lines={b.equity} total={b.equityTotal} />
            </div>
          </div>
          </details>
          <p className="text-xs text-slate-500 mt-4">基本是 dropshipping：公司的东西主要是钱（纽币在谁手上、换来的人民币），加上提前买的囤货；欠的是合伙人的垫付。资产 = 负债 + 净资产。都按发生那天的汇率，只有还没换的纽币按今天。</p>
        </section>
      </div>
    </div>
  );
}

function Side({ title, lines, total, empty }: { title: string; lines: BsLine[]; total: number; empty?: string }) {
  return (
    <div>
      <h3 className="text-sm font-semibold text-slate-600 mb-2">{title}</h3>
      <ul className="divide-y divide-slate-100 text-sm">
        {!lines.length && <li className="py-2 text-slate-500">{empty}</li>}
        {lines.map((l) => (
          <li key={l.label} className="py-2 flex justify-between gap-4">
            <span>{l.label}{l.note && <span className="block text-xs text-slate-500">{l.note}</span>}</span>
            <span className={`text-right ${tone(l.cny)}`}>{yuan(l.cny)}{l.nzd != null && <span className="block text-xs text-slate-500">NZ${l.nzd.toFixed(2)}</span>}</span>
          </li>
        ))}
        <li className="py-2 flex justify-between font-semibold"><span>合计</span><span className={tone(total)}>{yuan(total)}</span></li>
      </ul>
    </div>
  );
}

function Kpi({ label, value }: { label: string; value: string }) {
  return (
    <div className="bg-white p-4 rounded-xl shadow-sm border border-slate-200">
      <div className="text-sm text-slate-500 mb-2">{label}</div>
      <div className={`text-2xl font-bold ${value.startsWith("−") ? "text-rose-600" : "text-slate-900"}`}>{value}</div>
    </div>
  );
}
