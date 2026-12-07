"use client";

import { useEffect, useState } from "react";
import { AlertTriangle, ChevronRight, X } from "lucide-react";
import type { DetailMetric, StatementsCard } from "@/lib/statements-detail";

// The same eight numbers as the bots' brain card (lib/statements-detail.ts, owner 2026-12-07: ledger 里面的和 brain 聊天
// 里面的差不多): a tap opens the rows behind the number, as brain's sheet does.
const yuan = (n: number) => `${n < 0 ? "−" : ""}¥${Math.round(Math.abs(n)).toLocaleString("zh-CN")}`;

export function Tiles() {
  const [card, setCard] = useState<StatementsCard | null>(null);
  const [open, setOpen] = useState<DetailMetric | null>(null);
  useEffect(() => {
    fetch("/api/orders/statements/detail").then((r) => (r.ok ? r.json() : null)).then(setCard).catch(() => {});
  }, []);
  if (!card) return <div className="h-48 rounded-2xl bg-white border border-slate-200 animate-pulse" />;
  return (
    <section className="bg-white p-4 rounded-2xl shadow-sm border border-slate-200 space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        {card.period && <span className="text-xs px-2 py-0.5 rounded-full bg-slate-100 text-slate-600">{card.period}</span>}
        <span className={`text-xs px-2 py-0.5 rounded-full ${card.confidence.level === "high" ? "bg-emerald-50 text-emerald-700" : "bg-amber-50 text-amber-700"}`}>
          {card.confidence.level === "high" ? "可信" : "大致可信"}{card.confidence.note ? ` · ${card.confidence.note}` : ""}
        </span>
      </div>
      <p className="rounded-xl bg-orange-50 px-3 py-2 font-semibold text-slate-800">{card.text}</p>
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
        {card.metrics.map((m) => (
          <button key={m.label} onClick={() => setOpen(m)} className="relative text-left rounded-xl bg-slate-50 hover:bg-slate-100 p-3">
            <div className="text-xs text-slate-500 truncate pr-4">{m.label}</div>
            <div className={`text-2xl font-bold tabular-nums mt-1 ${m.value < 0 ? "text-rose-600" : "text-slate-900"}`}>{yuan(m.value)}</div>
            <ChevronRight className="w-4 h-4 text-slate-400 absolute top-3 right-2" />
          </button>
        ))}
      </div>
      {open && <Sheet m={open} onClose={() => setOpen(null)} />}
    </section>
  );
}

function Sheet({ m, onClose }: { m: DetailMetric; onClose: () => void }) {
  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/30" onClick={onClose}>
      <div className="w-full sm:max-w-lg max-h-[85vh] overflow-y-auto rounded-t-3xl sm:rounded-3xl bg-white p-4" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between">
          <h3 className="font-semibold text-slate-800">{m.label}</h3>
          <button onClick={onClose} aria-label="关闭" className="p-1 text-slate-500"><X className="w-5 h-5" /></button>
        </div>
        <div className={`text-center text-4xl font-bold my-3 ${m.value < 0 ? "text-rose-600" : "text-slate-900"}`}>{yuan(m.value)}</div>
        <ul className="divide-y divide-slate-100 rounded-2xl bg-slate-50">
          {!m.detail.rows.length && <li className="p-4 text-sm text-slate-500">没有</li>}
          {m.detail.rows.map((r, i) => (
            <li key={i} className="flex items-start gap-3 p-3">
              {r.image && (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={r.image} alt="" loading="lazy" className="w-14 h-14 rounded-xl object-cover bg-slate-200 shrink-0" />
              )}
              {r.flag && <AlertTriangle className="w-5 h-5 text-amber-500 shrink-0 mt-0.5" />}
              <div className="flex-1 min-w-0">
                <div className="text-sm text-slate-800">{r.label}</div>
                {r.sub && <div className={`text-xs ${r.flag ? "text-amber-600" : "text-slate-500"}`}>{r.sub}</div>}
              </div>
              {r.value && <div className="font-bold tabular-nums text-sm shrink-0">{r.value}</div>}
            </li>
          ))}
        </ul>
        {m.detail.note && <p className="text-xs text-slate-500 mt-2 px-1">{m.detail.note}</p>}
      </div>
    </div>
  );
}
