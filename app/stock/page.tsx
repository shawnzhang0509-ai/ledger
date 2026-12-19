"use client";

import { useEffect, useState } from "react";
import { AuthGate } from "@/components/auth-gate";
import { LOCATIONS, STOCK_LABELS, STOCK_STATUS, isUnsold, StockLine, StockReport, StockStatus } from "@/lib/stock";
import { calculatePurchaseCostNzd } from "@/lib/data";
import { Edit2, Plus, RefreshCw, Trash2, X } from "lucide-react";

// Every car from bought to sold: where it is, what it cost to land, which sale it went to.
// Same numbers the bots send as a card (`dt stock card`). Selling and returns go through the bots
// (`dt stock sell|return`), so the cost moves into or out of the books exactly once.
const money = (n: number) => `${n < 0 ? "−" : ""}$${Math.abs(n).toFixed(2)}`;
type Filter = "unsold" | StockStatus | "all";

export default function StockPage() {
  return (
    <AuthGate>
      <StockContent />
    </AuthGate>
  );
}

function StockContent() {
  const [s, setS] = useState<StockReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>("unsold");
  const [editing, setEditing] = useState<Partial<StockLine> | null>(null);
  const [shot, setShot] = useState<Shot | null>(null);
  const load = () => {
    setError(null);
    fetch("/api/stock/report", { cache: "no-store" })
      .then(async (r) => (r.ok ? setS(await r.json()) : setError(`读取失败（${r.status}）`)))
      .catch(() => setError("无法连接服务器"));
  };
  useEffect(load, []);

  const save = async (item: Partial<StockLine>) => {
    const r = await fetch("/api/stock", { method: item.id ? "PATCH" : "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify(item) });
    if (!r.ok) return alert(`保存失败：${(await r.json().catch(() => ({}))).error || r.status}`);
    setEditing(null);
    load();
  };
  const remove = async (i: StockLine) => {
    if (!confirm(`删除「${i.model}」这条库存记录？（只删库存这一行，不动账本）`)) return;
    await fetch(`/api/stock?id=${i.id}`, { method: "DELETE" });
    load();
  };

  if (error) return <div className="p-8 text-red-700">{error}</div>;
  if (!s) return <div className="p-8 text-slate-500">加载中…</div>;
  const t = s.totals;
  const shown = s.items.filter((i) => filter === "all" || (filter === "unsold" ? isUnsold(i) : i.status === filter));

  return (
    <div className="min-h-screen bg-slate-50">
      <div className="max-w-7xl mx-auto p-4 lg:p-8 space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-bold text-slate-900">库存</h1>
            <p className="text-slate-500 text-sm mt-1">每台车：在哪 · 落地成本 · 卖给了哪一单</p>
          </div>
          <div className="flex flex-wrap items-center gap-4 text-sm">
            <button onClick={load} className="flex items-center gap-1 text-slate-500 hover:text-slate-800"><RefreshCw className="w-4 h-4" />刷新</button>
            <button onClick={() => setEditing({ status: "InTransit", location: "China", acquiredAt: new Date().toISOString().slice(0, 10) })}
              className="flex items-center gap-1 px-3 py-1.5 rounded-lg bg-slate-900 text-white hover:bg-slate-700"><Plus className="w-4 h-4" />登记一台</button>
          </div>
        </div>

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <Kpi label="在库台数" value={`${t.inStock} 台`} />
          <Kpi label="在库成本（落地）" value={money(t.stockCost)} />
          <Kpi label="已上架" value={`${t.listed} 台`} />
          <Kpi label="本月售出" value={`${t.soldThisMonth} 台`} tone="green" />
        </div>

        {s.flags.length > 0 && (
          <Box title={`需要核对（${s.flags.length} 台）`} tone="amber">
            <ul className="list-disc ml-5 space-y-1 text-sm text-slate-700">
              {s.flags.map((f, n) => <li key={n}><a href={`#${f.id}`} className="font-medium text-slate-800 hover:underline">{f.model}</a>：{f.flag}</li>)}
            </ul>
          </Box>
        )}

        <Box title="逐台明细">
          <div className="flex flex-wrap gap-2 mb-3 text-sm">
            {(["unsold", ...STOCK_STATUS, "all"] as Filter[]).map((f) => (
              <button key={f} onClick={() => setFilter(f)}
                className={`px-3 py-1 rounded-full border ${filter === f ? "bg-slate-900 text-white border-slate-900" : "border-slate-300 text-slate-600 hover:bg-white"}`}>
                {f === "unsold" ? "未售" : f === "all" ? "全部" : STOCK_LABELS[f]}
                {f !== "all" && f !== "unsold" && ` ${t.byStatus[f].count}`}
              </button>
            ))}
          </div>
          <div className="overflow-x-auto -mx-4 px-4">
            <table className="w-full text-sm whitespace-nowrap">
              <thead>
                <tr className="text-left text-slate-500 border-b">
                  {["车型", "货号", "状态", "在哪", "进货（人民币）", "空运", "快递", "落地成本", "进货日", "Trade Me", "销售单", ""].map((h) => <th key={h} className="py-2 pr-4 font-medium">{h}</th>)}
                </tr>
              </thead>
              <tbody>
                {shown.map((i) => (
                  <tr key={i.id} id={i.id} className={`border-b last:border-0 ${i.flags.length ? "bg-amber-50" : ""}`}>
                    <td className="py-2 pr-4 max-w-[300px] truncate" title={i.notes}>{i.model}<span className="text-slate-400"> {[i.brand, i.scale].filter(Boolean).join(" ")}</span></td>
                    <td className="pr-4">{i.ref || <span className="text-amber-600">缺</span>}</td>
                    <td className="pr-4">{STOCK_LABELS[i.status]}</td>
                    <td className="pr-4 text-slate-500">{i.location || "—"}</td>
                    <td className="pr-4">{/* 人民币本位 (owner 2026-12-16: 这里为啥不直接显示人民币): the yuan paid, with the day's rate and the NZ$ it makes */}
                      {i.purchaseCostCny ? <>¥{i.purchaseCostCny.toLocaleString("en-NZ")}{i.exchangeRate ? <span className="block text-xs text-slate-400">÷ {i.exchangeRate} = {money(i.purchaseCost)}</span> : null}</>
                        : i.purchaseCost ? <>{money(i.purchaseCost)}<span className="block text-xs text-slate-400">没填人民币</span></> : <span className="text-amber-600">缺</span>}</td>
                    <td className="pr-4">{money(i.airFreight)}</td>
                    <td className="pr-4">{money(i.courierCost)}</td>
                    <td className="pr-4 font-medium">{money(i.landedCost)}</td>
                    <td className="pr-4 text-slate-500">{i.acquiredAt || "—"}</td>
                    <td className="pr-4">{i.listingId ? <a className="text-blue-700 hover:underline" href={`https://www.trademe.co.nz/a/listing/${i.listingId}`} target="_blank" rel="noopener noreferrer">{i.listingId}</a> : "—"}</td>
                    <td className="pr-4">{i.orderId || (i.returnedFrom ? <span className="text-slate-500">退回自 {i.returnedFrom}</span> : "—")}</td>
                    <td className="pr-2">
                      <button onClick={() => setEditing(i)} className="p-1 text-slate-400 hover:text-slate-800" title="编辑"><Edit2 className="w-4 h-4" /></button>
                      <button onClick={() => remove(i)} className="p-1 text-slate-400 hover:text-red-600" title="删除"><Trash2 className="w-4 h-4" /></button>
                    </td>
                  </tr>
                ))}
                {!shown.length && <tr><td colSpan={12} className="py-6 text-center text-slate-400">没有记录</td></tr>}
              </tbody>
            </table>
          </div>
          <p className="text-xs text-slate-500 mt-3">落地成本 = 进货价（人民币 ÷ 汇率）+ 空运 + 快递。卖出、退货请让机器人做（dt stock sell / return），成本会带进或带出那条销售，账本里只算一次。</p>
        </Box>
      </div>
      {editing && <StockForm item={editing} onSave={save} onClose={() => setEditing(null)}
        onShot={(r) => { setEditing(null); setShot(r); }} />}
      {shot && <ShotList shot={shot} onClose={() => setShot(null)} onDone={() => { setShot(null); load(); }} />}
    </div>
  );
}

type ShotCar = { model: string; brand: string | null; scale: string | null; cny: number | null };
type Shot = { cars: ShotCar[]; day: string | null };
const WHERE = [["InTransit", "China", "🇨🇳 在中国"], ["InTransit", "In transit", "✈️ 在路上"], ["InStock", "NZ", "🇳🇿 到新西兰"]] as const;

// 截图 → 车和进价 (owner 2026-12-13: 库存登记一台车还是不能上传读截屏): shrunk to a small JPEG here (the upload goes to
// Beijing), read by /api/stock/read-screenshot; the person checks the list before anything is saved.
async function readShot(file: File): Promise<Shot> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, 1400 / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  const res = await fetch("/api/stock/read-screenshot", { method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ image: canvas.toDataURL("image/jpeg", 0.75) }) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.cars?.length) throw new Error(data.error || "没读出车来");
  return data;
}

function ShotList({ shot, onClose, onDone }: { shot: Shot; onClose: () => void; onDone: () => void }) {
  const [cars, setCars] = useState<ShotCar[]>(shot.cars);
  const [where, setWhere] = useState<(typeof WHERE)[number]>(WHERE[0]);
  const [busy, setBusy] = useState("");
  const edit = (n: number, k: "model" | "cny", v: string) =>
    setCars((cs) => cs.map((c, i) => (i !== n ? c : k === "model" ? { ...c, model: v } : { ...c, cny: v === "" ? null : Number(v) })));
  const total = cars.reduce((t, c) => t + (c.cny || 0), 0);
  const go = async () => {
    const day = shot.day ?? new Date().toISOString().slice(0, 10);
    for (let n = 0; n < cars.length; n++) {
      const c = cars[n];
      if (!c.model.trim()) continue;
      setBusy(`正在登记 ${n + 1} / ${cars.length}…`);
      const r = await fetch("/api/stock", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ model: c.model.trim(), brand: c.brand ?? "", scale: c.scale ?? "", purchaseCostCny: c.cny ?? 0,
          status: where[0], location: where[1], acquiredAt: day }) });
      if (!r.ok) { setBusy(""); return alert(`第 ${n + 1} 台没存上：${(await r.json().catch(() => ({}))).error || r.status}`); }
    }
    onDone();
  };
  return (
    <div className="fixed inset-0 bg-black/40 flex items-center justify-center p-4 z-50">
      <div className="bg-white rounded-xl shadow-xl w-full max-w-2xl max-h-[90vh] overflow-y-auto p-6 space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-semibold">📸 截图里读到 {cars.length} 台</h2>
          <button type="button" onClick={onClose} className="text-slate-400 hover:text-slate-800"><X className="w-5 h-5" /></button>
        </div>
        <p className="text-sm text-slate-500">看一眼，不对的直接改；不要的点 ✕。</p>
        <ul className="space-y-2">
          {cars.map((c, n) => (
            <li key={n} className="flex items-center gap-2">
              <input className="min-w-0 flex-1 px-3 py-2.5 border border-slate-300 rounded-xl text-sm" value={c.model} onChange={(e) => edit(n, "model", e.target.value)} />
              <input className={`w-24 px-3 py-2.5 border rounded-xl text-sm ${c.cny ? "border-slate-300" : "border-amber-400 bg-amber-50"}`}
                inputMode="decimal" placeholder="¥ 缺" value={c.cny ?? ""} onChange={(e) => edit(n, "cny", e.target.value)} />
              <button type="button" onClick={() => setCars((cs) => cs.filter((_, i) => i !== n))} className="p-2 text-slate-400 hover:text-red-600"><X className="w-4 h-4" /></button>
            </li>
          ))}
        </ul>
        <div className="grid grid-cols-3 gap-2">
          {WHERE.map((w) => (
            <button key={w[1]} type="button" onClick={() => setWhere(w)}
              className={`h-12 rounded-xl border text-sm font-semibold ${where[1] === w[1] ? "bg-slate-900 text-white border-slate-900" : "border-slate-300 text-slate-700"}`}>{w[2]}</button>
          ))}
        </div>
        <div className="flex items-center justify-between pt-2">
          <span className="text-sm text-slate-600">合计 <b>¥{Math.round(total * 100) / 100}</b>{shot.day ? ` · ${shot.day}` : ""}</span>
          <button type="button" disabled={!!busy || !cars.length} onClick={go}
            className="px-6 py-3 rounded-xl bg-slate-900 text-white text-base font-semibold disabled:opacity-50">{busy || `登记这 ${cars.length} 台`}</button>
        </div>
      </div>
    </div>
  );
}

function StockForm({ item, onSave, onClose, onShot }: { item: Partial<StockLine>; onSave: (i: Partial<StockLine>) => void; onClose: () => void;
  onShot: (s: Shot) => void }) {
  const [f, setF] = useState<Partial<StockLine>>(item);
  const [reading, setReading] = useState("");
  const set = (k: keyof StockLine, v: string | number) => setF((p) => ({ ...p, [k]: v }));
  const num = (k: keyof StockLine) => ({ type: "number", step: "0.01", min: 0, value: (f[k] as number) ?? "",
    onChange: (e: React.ChangeEvent<HTMLInputElement>) => set(k, e.target.value === "" ? 0 : Number(e.target.value)) });
  const txt = (k: keyof StockLine) => ({ value: (f[k] as string) ?? "", onChange: (e: React.ChangeEvent<HTMLInputElement>) => set(k, e.target.value) });
  const fromCny = calculatePurchaseCostNzd(Number(f.purchaseCostCny) || 0, Number(f.exchangeRate) || 0);
  const purchase = fromCny || Number(f.purchaseCost) || 0;
  const landed = purchase + (Number(f.airFreight) || 0) + (Number(f.courierCost) || 0);
  const input = "w-full px-3 py-2 border border-slate-300 rounded-lg text-sm";
  const big = "w-full px-3 py-3 border border-slate-300 rounded-xl text-base";
  const field = (label: string, el: React.ReactNode) => <label className="block text-sm"><span className="text-slate-600">{label}</span>{el}</label>;
  return (
    <div className="fixed inset-0 bg-black/40 flex items-center justify-center p-4 z-50">
      <form onSubmit={(e) => { e.preventDefault(); onSave({ ...f, purchaseCost: purchase }); }}
        className="bg-white rounded-xl shadow-xl w-full max-w-2xl max-h-[90vh] overflow-y-auto p-6 space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-semibold">{f.id ? "编辑库存" : "登记一台车"}</h2>
          <button type="button" onClick={onClose} className="text-slate-400 hover:text-slate-800"><X className="w-5 h-5" /></button>
        </div>
        {!f.id && (
          <label className={`flex h-14 items-center justify-center gap-2 rounded-xl border-2 border-dashed text-base font-semibold cursor-pointer ${
            reading.startsWith("正在") ? "border-slate-300 text-slate-500" : "border-slate-900 text-slate-900"}`}>
            {reading || "📸 传截图，AI 认车和进价"}
            <input type="file" accept="image/*" className="hidden" disabled={reading.startsWith("正在")} onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (!file) return;
              setReading("正在读截图，大约 20 秒…");
              readShot(file).then(onShot).catch((err) => setReading(`${err instanceof Error ? err.message : "没读出来"}，再传一张或手填`));
            }} />
          </label>
        )}
        {!f.id && <p className="text-center text-xs text-slate-400">或者手填一台 👇</p>}
        {/* owner 12-13 (这个可以简单点么): a new car needs a name, the yuan paid and where it is; the rest can wait */}
        <div className="space-y-3">
          {field("车型 *", <input required className={big} placeholder="比如 Ferrari 250 GTO 红" {...txt("model")} />)}
          {field("进货价（人民币）", <input className={big} inputMode="decimal" placeholder="¥" {...num("purchaseCostCny")} />)}
          <div className="grid grid-cols-3 gap-2">
            {WHERE.map(([st, loc, label]) => (
              <button key={loc} type="button" onClick={() => setF((p) => ({ ...p, status: st, location: loc }))}
                className={`h-12 rounded-xl border text-sm font-semibold ${f.location === loc ? "bg-slate-900 text-white border-slate-900" : "border-slate-300 text-slate-700"}`}>
                {label}
              </button>
            ))}
          </div>
        </div>
        <details open={!!f.id} className="rounded-lg border border-slate-200 px-3 py-2">
          <summary className="text-sm text-slate-600 cursor-pointer py-1">更多（货号、品牌、运费、汇率、日期…）可以以后补</summary>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-3">
          {field("货号", <input className={input} {...txt("ref")} />)}
          {field("品牌", <input className={input} {...txt("brand")} />)}
          {field("比例", <input className={input} placeholder="1:18" {...txt("scale")} />)}
          {field("汇率（1 NZD = ? CNY）", <input className={input} {...num("exchangeRate")} step="0.0001" />)}
          {field("进货价（NZ$，没有人民币时填）", <input className={input} {...num("purchaseCost")} disabled={fromCny > 0} />)}
          {field("空运（NZ$）", <input className={input} {...num("airFreight")} />)}
          {field("快递 / 回程运费（NZ$）", <input className={input} {...num("courierCost")} />)}
          {field("状态", <select className={input} value={f.status} onChange={(e) => set("status", e.target.value)}>
            {STOCK_STATUS.map((st) => <option key={st} value={st}>{STOCK_LABELS[st]}</option>)}</select>)}
          {field("在哪", <select className={input} value={f.location} onChange={(e) => set("location", e.target.value)}>
            {LOCATIONS.map((l) => <option key={l} value={l}>{l}</option>)}</select>)}
          {field("进货日期", <input type="date" className={input} {...txt("acquiredAt")} />)}
          {field("Trade Me listing id", <input className={input} {...txt("listingId")} />)}
          {field("销售单号（KP-…）", <input className={input} {...txt("orderId")} />)}
          </div>
          <div className="pt-3">{field("备注", <textarea className={input} rows={2} value={f.notes ?? ""} onChange={(e) => set("notes", e.target.value)} />)}</div>
        </details>
        <div className="flex items-center justify-between pt-2">
          <span className="text-sm text-slate-600">{landed > 0 ? <>落地成本：<b>{money(Math.round(landed * 100) / 100)}</b></> : null}</span>
          <button className="px-6 py-3 rounded-xl bg-slate-900 text-white hover:bg-slate-700 text-base font-semibold">保存</button>
        </div>
      </form>
    </div>
  );
}

function Kpi({ label, value, tone }: { label: string; value: string; tone?: "green" }) {
  return (
    <div className="bg-white p-4 rounded-xl shadow-sm border border-slate-200">
      <div className="text-sm text-slate-500 mb-2">{label}</div>
      <div className={`text-2xl font-bold ${tone === "green" ? "text-emerald-600" : "text-slate-900"}`}>{value}</div>
    </div>
  );
}

function Box({ title, tone, children }: { title: string; tone?: "amber"; children: React.ReactNode }) {
  return (
    <section className={`p-4 rounded-xl shadow-sm border ${tone === "amber" ? "bg-amber-50/60 border-amber-200" : "bg-white border-slate-200"}`}>
      <h2 className="font-semibold text-slate-800 mb-3">{title}</h2>
      {children}
    </section>
  );
}
