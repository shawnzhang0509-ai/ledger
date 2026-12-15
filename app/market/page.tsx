"use client";

import { useEffect, useState } from "react";
import { AuthGate } from "@/components/auth-gate";
import { MarketReport, Other, PriceLine, RADAR_LABELS, REF_LABELS } from "@/lib/market";
import { RefreshCw } from "lucide-react";

// The market, kept here: Bay Hobbies and other prices for the same car, maker refs (货号), demand per car family,
// 新品雷达. People check and decide on this page; the bots do the same through /api/market/bot (`dt market …`) and
// send this page's numbers as cards (`dt market card`).
const nzTime = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString("zh-CN", { timeZone: "Pacific/Auckland", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false }) : "—";
const nz = (n: number | null | undefined) => (n == null ? "—" : `$${Math.round(n).toLocaleString("en-NZ")}`);
type Tab = "prices" | "refs" | "demand" | "radar";
const TABS: [Tab, string][] = [["prices", "比价"], ["refs", "缺货号"], ["demand", "车系需求"], ["radar", "新品雷达"]];

async function act(body: Record<string, unknown>) {
  const r = await fetch("/api/market/bot", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  if (!r.ok) alert(`没保存：${(await r.json().catch(() => ({}))).error || r.status}`);
  return r.ok;
}

export default function MarketPage() {
  return (
    <AuthGate>
      <MarketContent />
    </AuthGate>
  );
}

function MarketContent() {
  const [s, setS] = useState<MarketReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>("prices");
  const load = () => {
    setError(null);
    fetch("/api/market", { cache: "no-store" })
      .then(async (r) => (r.ok ? setS(await r.json()) : setError(`读取失败（${r.status}）`)))
      .catch(() => setError("无法连接服务器"));
  };
  useEffect(load, []);
  const run = async (body: Record<string, unknown>) => { if (await act(body)) load(); };

  if (error) return <div className="p-8 text-red-700">{error}</div>;
  if (!s) return <div className="p-8 text-slate-500">加载中…</div>;

  return (
    <div className="min-h-screen bg-slate-50">
      <div className="max-w-7xl mx-auto p-4 lg:p-8 space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-bold text-slate-900">比价</h1>
            <p className="text-slate-500 text-sm mt-1">同款比价 · 货号 · 需求 · 选品。在这里点和跟 bot 说是一样的。</p>
          </div>
          <div className="flex flex-wrap items-center gap-4 text-sm">
            <button onClick={load} className="flex items-center gap-1 text-slate-500 hover:text-slate-800"><RefreshCw className="w-4 h-4" />刷新</button>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          {TABS.map(([id, label]) => (
            <button key={id} onClick={() => setTab(id)}
              className={`px-4 py-2 rounded-lg text-sm font-medium ${tab === id ? "bg-slate-900 text-white" : "bg-white border border-slate-300 text-slate-700"}`}>
              {label}{id === "refs" ? `（${s.missing_refs.length}）` : id === "prices" && s.unchecked_prices.length ? `（${s.unchecked_prices.length} 待核对）` : ""}</button>
          ))}
        </div>
        {tab === "prices" && <Prices s={s} run={run} />}
        {tab === "refs" && <Refs s={s} run={run} />}
        {tab === "demand" && <Demand s={s} />}
        {tab === "radar" && <Radar s={s} run={run} />}
      </div>
    </div>
  );
}

type Run = (body: Record<string, unknown>) => void;

type Filter = "all" | "dear" | "ok" | "alone" | "noref";
const DEAR_PCT = 15;   // dearer than this vs the nearest same/similar car = red
const host = (u: string) => { try { return new URL(u).hostname.replace(/^www\./, ""); } catch { return u; } };
// the nearest other price for a car: same ref first (Bay Hobbies or a checked Trade Me seller), else Bay Hobbies' same model
// else the cheapest same-looking car (same model, year and colour on eBay or Trade Me; Bay Hobbies' other colour last)
const rival = (p: PriceLine) => p.market?.price ?? p.others[0]?.total_nzd ?? p.bayhobbies?.price ?? null;
const gap = (p: PriceLine) => (p.our_price && rival(p) ? Math.round(((p.our_price - (rival(p) as number)) / (rival(p) as number)) * 100) : null);
const kind = (p: PriceLine): Filter => { const g = gap(p); return g == null ? "alone" : g > DEAR_PCT ? "dear" : "ok"; };
// 🇳🇿 only New Zealand sellers (owner 2026-12-15: 仅新西兰本地卖家的比较，剔除 eBay 和不剔除两个模式): other Trade Me
// sellers, Bay Hobbies and recorded .nz shops; eBay (worldwide, postage to NZ included) only in 🌏.
type Mode = "nz" | "all";
const isLocal = (o: Other) => o.kind === "trademe" || (o.kind === "recorded" && host(o.url).endsWith(".nz"));
const inMode = (p: PriceLine, mode: Mode): PriceLine => {
  if (mode === "all") return p;
  const others = p.others.filter(isLocal);
  const same = [...(p.bayhobbies?.match === "ref" ? [{ price: p.bayhobbies.price, source: "Bay Hobbies" }] : []),
    ...others.filter((o) => o.checked).map((o) => ({ price: o.total_nzd, source: o.source }))].sort((a, b) => a.price - b.price)[0] ?? null;
  return { ...p, others, market: same };
};

function Prices({ s: raw, run }: { s: MarketReport; run: Run }) {
  const [mode, setModeState] = useState<Mode>("nz");
  useEffect(() => { try { if (localStorage.getItem("market-mode") === "all") setModeState("all"); } catch { /* private mode */ } }, []);
  const setMode = (m: Mode) => { setModeState(m); try { localStorage.setItem("market-mode", m); } catch { /* private mode */ } };
  const s = { ...raw, products: raw.products.map((p) => inMode(p, mode)) };
  const modes = (
    <div className="inline-flex rounded-full bg-slate-200 p-1 text-sm">
      {([["nz", "🇳🇿 只看新西兰卖家"], ["all", "🌏 含 eBay 海外"]] as const).map(([k, label]) => (
        <button key={k} onClick={() => setMode(k)} className={`px-3 py-1 rounded-full ${mode === k ? "bg-white shadow font-semibold text-slate-900" : "text-slate-600"}`}>{label}</button>
      ))}
    </div>
  );
  const [order, setOrder] = useState<"default" | "margin" | "cost" | "gap" | "sold">("gap");   // owner 2026-11-05: which car earns most
  const [filter, setFilter] = useState<Filter>("all");
  const [car, setCar] = useState<string | null>(null);   // ?car=<product id>: brain's 比价 card opens one car here
  useEffect(() => { setCar(new URLSearchParams(window.location.search).get("car")); }, []);
  const n = { dear: 0, ok: 0, alone: 0 } as Record<"dear" | "ok" | "alone", number>;
  for (const p of s.products) n[kind(p) as "dear" | "ok" | "alone"] += 1;
  const noref = s.products.filter((p) => p.ref_status !== "confirmed").length;
  const one = car ? s.products.find((p) => p.product === car) : null;
  if (one) return (
    <div className="space-y-3 max-w-md">
      {modes}
      <PriceCard p={one} run={run} all />
      <button onClick={() => { setCar(null); window.history.replaceState(null, "", "/market"); }} className="text-sm text-blue-600">← 看全部 {s.products.length} 台</button>
    </div>
  );
  const shown = s.products.filter((p) => filter === "all" || (filter === "noref" ? p.ref_status !== "confirmed" : kind(p) === filter));
  const sorted = order === "default" ? shown : [...shown].sort((a, b) =>
    order === "margin" ? (b.margin_est_nzd ?? -1e9) - (a.margin_est_nzd ?? -1e9)
      : order === "cost" ? (b.goods_cost_nzd ?? -1) - (a.goods_cost_nzd ?? -1)
        : order === "sold" ? (b.sold ?? 0) - (a.sold ?? 0) || (b.watchers ?? 0) - (a.watchers ?? 0)
          : (gap(b) ?? -1e9) - (gap(a) ?? -1e9));
  const tile = (f: Filter, icon: string, label: string, count: number, tone: string) => (
    <button key={f} onClick={() => setFilter(filter === f ? "all" : f)}
      className={`flex-1 min-w-[7rem] rounded-2xl p-3 text-left border-2 ${filter === f ? "border-slate-900" : "border-transparent"} ${tone}`}>
      <div className="text-2xl font-bold">{icon} {count}</div><div className="text-sm">{label}</div>
    </button>
  );
  const total = s.refs.confirmed + s.refs.candidate + s.refs.unknown || 1;
  return (
    <>
      <div className="flex flex-wrap items-center gap-3">{modes}
        <span className="text-xs text-slate-500">{mode === "nz" ? "对手：Trade Me 别家、Bay Hobbies、记下的 .nz 网店" : "对手再加 eBay 全球卖家（含寄到新西兰的运费，按当天汇率换成纽币）"}</span></div>
      <div className="flex flex-wrap gap-3">
        {tile("dear", "🔴", `比别人贵 ${DEAR_PCT}% 以上`, n.dear, "bg-red-50 text-red-800")}
        {tile("ok", "🟢", "差不多或更便宜", n.ok, "bg-emerald-50 text-emerald-800")}
        {tile("alone", "⚪", "没找到对手", n.alone, "bg-slate-100 text-slate-700")}
        {tile("noref", "🔢", "货号没确认", noref, "bg-amber-50 text-amber-800")}
      </div>
      <div>
        <div className="flex h-3 rounded-full overflow-hidden bg-slate-200">
          <div className="bg-emerald-500" style={{ width: `${(s.refs.confirmed / total) * 100}%` }} />
          <div className="bg-amber-400" style={{ width: `${(s.refs.candidate / total) * 100}%` }} />
        </div>
        <p className="text-xs text-slate-500 mt-1">货号 ✅ 已确认 {s.refs.confirmed} · 🟡 待核对 {s.refs.candidate} · ⚪ 未知 {s.refs.unknown}　｜　Bay Hobbies 看于 {nzTime(s.bayhobbies_seen)} · 毛利 = 我们 − 进货 − ${s.freight_est_nzd} 运费估计</p>
      </div>
      {s.unchecked_prices.length > 0 && (
        <Box title={`bot 找到、还没人核对的价格（${s.unchecked_prices.length}）`} tone="amber">
          <ul className="space-y-2 text-sm">
            {s.unchecked_prices.map((o) => (
              <li key={o.id} className="flex flex-wrap items-center gap-3">
                <a href={o.url} target="_blank" rel="noreferrer" className="text-blue-600 hover:underline">{o.name} · {o.source} {nz(o.total_nzd)} ↗</a>
                <button onClick={() => run({ action: "price-status", id: o.id, status: "confirmed" })} className="px-2 py-0.5 rounded bg-emerald-600 text-white">是同款</button>
                <button onClick={() => { const why = prompt("哪里不对？（比如颜色不同、1:43）"); if (why !== null) run({ action: "price-status", id: o.id, status: "rejected", why }); }}
                  className="px-2 py-0.5 rounded border border-slate-300">不是</button>
              </li>
            ))}
          </ul>
        </Box>
      )}
      <SalesVsPrice s={s} open={(id) => { setCar(id); window.history.replaceState(null, "", `/market?car=${encodeURIComponent(id)}`); window.scrollTo(0, 0); }} />
      <div className="flex flex-wrap gap-2 text-sm">
        {([["gap", "最贵的在前"], ["sold", "卖得最多的在前"], ["margin", "最赚的在前"], ["cost", "按进货价"], ["default", "默认"]] as const).map(([k, label]) => (
          <button key={k} onClick={() => setOrder(k)}
            className={`px-3 py-1 rounded-full border ${order === k ? "bg-slate-800 text-white border-slate-800" : "border-slate-300 text-slate-600 bg-white"}`}>{label}</button>
        ))}
        <span className="text-slate-400 self-center">{sorted.length} 台</span>
      </div>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {sorted.map((p) => <PriceCard key={p.product} p={p} run={run} />)}
      </div>
    </>
  );
}

// 价格和销量 (owner 2026-12-15: 把历史销量也放进去，一下子看出价格的相关性): each car a dot, across = how much dearer than
// the nearest other seller, up = how many we sold since the first sale. Few sales so far: read it as a direction.
function SalesVsPrice({ s, open }: { s: MarketReport; open: (id: string) => void }) {
  const pts = s.products.map((p) => ({ p, g: gap(p) })).filter((x): x is { p: PriceLine; g: number } => x.g != null && x.p.sold != null);
  if (pts.length < 3) return null;
  const W = 640, H = 220, L = 36, B = 28, T = 10, R = 10;
  const gx = (g: number) => L + ((Math.max(-40, Math.min(80, g)) + 40) / 120) * (W - L - R);
  const maxSold = Math.max(1, ...pts.map((x) => x.p.sold as number));
  const gy = (n: number) => H - B - (n / maxSold) * (H - B - T);
  const avg = (xs: PriceLine[]) => (xs.length ? (xs.reduce((a, p) => a + (p.sold ?? 0), 0) / xs.length).toFixed(1) : "—");
  const dear = pts.filter((x) => x.g > DEAR_PCT).map((x) => x.p), ok = pts.filter((x) => x.g <= DEAR_PCT).map((x) => x.p);
  const seen = new Map<string, number>();   // dots at the same spot step sideways a little
  return (
    <Box title="价格和销量：越往右越贵，越往上卖得越多">
      <p className="text-sm mb-2">🔴 比别人贵 {DEAR_PCT}% 以上的 {dear.length} 台，平均每台卖了 <b>{avg(dear)}</b> 台 · 🟢 差不多或更便宜的 {ok.length} 台，平均每台卖了 <b>{avg(ok)}</b> 台
        <span className="text-slate-400">（销量从第一单算起，单数还少，只看方向；点一个点看那台车）</span></p>
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-auto">
        <rect x={gx(DEAR_PCT)} y={T} width={gx(80) - gx(DEAR_PCT)} height={H - B - T} fill="#fef2f2" />
        <line x1={gx(0)} x2={gx(0)} y1={T} y2={H - B} stroke="#94a3b8" strokeDasharray="3 3" />
        <line x1={L} x2={W - R} y1={H - B} y2={H - B} stroke="#cbd5e1" />
        {[-40, -20, 0, 20, 40, 60, 80].map((g) => <text key={g} x={gx(g)} y={H - 10} fontSize="11" textAnchor="middle" fill="#64748b">{g > 0 ? "+" : ""}{g}%</text>)}
        {Array.from({ length: maxSold + 1 }, (_, n) => <text key={n} x={L - 8} y={gy(n) + 4} fontSize="11" textAnchor="end" fill="#64748b">{n}</text>)}
        <text x={L} y={T + 2} fontSize="11" fill="#64748b" dy="-2">卖了几台</text>
        {pts.map(({ p, g }) => {
          const k = `${Math.round(gx(g) / 8)}-${p.sold}`, i = seen.get(k) ?? 0;
          seen.set(k, i + 1);
          return (
            <circle key={p.product} cx={gx(g) + (i % 2 ? 1 : -1) * Math.ceil(i / 2) * 7} cy={gy(p.sold as number)} r={p.sold ? 6 : 4}
              fill={g > DEAR_PCT ? "#ef4444" : "#10b981"} fillOpacity={p.sold ? 0.9 : 0.45} className="cursor-pointer" onClick={() => open(p.product)}>
              <title>{p.name}：{g > 0 ? "+" : ""}{g}% · 卖了 {p.sold} 台 · {p.watchers ?? 0} 人收藏</title>
            </circle>
          );
        })}
      </svg>
    </Box>
  );
}

const REF_ICON: Record<PriceLine["ref_status"], string> = { confirmed: "✅", candidate: "🟡", unknown: "⚪" };

function PriceCard({ p, run, all }: { p: PriceLine; run: Run; all?: boolean }) {
  const [open, setOpen] = useState(false);
  type Bar = { label: string; price: number; tone: string; url?: string; tag?: string };
  const bars: Bar[] = [];
  if (p.our_price) bars.push({ label: "我们", price: p.our_price, tone: "bg-slate-800" });
  if (p.bayhobbies) bars.push({ label: "Bay Hobbies", price: p.bayhobbies.price, tone: p.bayhobbies.match === "ref" ? "bg-blue-500" : "bg-blue-300",
    url: p.bayhobbies.url ?? undefined, tag: p.bayhobbies.match === "ref" ? "同款" : "同车型" });
  const firstOf = new Set<string>();
  const each = all ? p.others : p.others.filter((o) => (firstOf.has(o.source) ? false : (firstOf.add(o.source), true)));   // cheapest per shop; one car: all
  for (const o of each) bars.push({ label: o.source, price: o.total_nzd, tone: o.checked ? "bg-violet-500" : "bg-violet-300", url: o.url,
    tag: [o.checked ? "同款（货号一致）" : "同车型同颜色", o.kind === "ebay" ? "含寄到新西兰运费" : o.shipping_known ? "" : "不含运费"].filter(Boolean).join(" · ") });
  if (p.goods_cost_nzd != null) bars.push({ label: "进货", price: p.goods_cost_nzd, tone: "bg-amber-400" });
  const max = Math.max(1, ...bars.map((b) => b.price));
  const g = gap(p);
  const editCost = () => { const cny = prompt("进货价（人民币，可以填区间 250-300，留空 = 清除）", p.cost_range ? p.cost_range.join("-") : p.cost_cny != null ? String(p.cost_cny) : ""); if (cny !== null) run({ action: "cost", product_id: p.product, cny: cny.trim() }); };
  const confirmRef = () => { const ref = prompt("盒子标签上的货号（比如 182805）", p.ref ?? ""); if (ref) run({ action: "ref", product_id: p.product, ref: ref.trim(), status: "confirmed", sources: ["盒子标签（页面确认）"] }); };
  return (
    <section className="bg-white rounded-2xl border border-slate-200 shadow-sm p-3 flex flex-col gap-3">
      <div className="flex gap-3">
        {p.image ? <img src={p.image} alt="" loading="lazy" className="w-20 h-20 shrink-0 rounded-xl object-cover bg-slate-100" /> : <div className="w-20 h-20 shrink-0 rounded-xl bg-slate-100" />}
        <div className="min-w-0 flex-1">
          <div className="font-semibold text-slate-900 leading-snug line-clamp-2">{p.name}</div>
          <button onClick={() => setOpen(!open)} className="mt-1 text-sm text-slate-600 hover:text-slate-900">
            {p.brand ?? ""} {p.ref ?? "货号？"} {REF_ICON[p.ref_status]} <span className="text-xs text-slate-400">{p.ref_confidence === "checked" ? "盒子" : p.ref_confidence ?? REF_LABELS[p.ref_status]} {open ? "▲" : "▼"}</span>
          </button>
        </div>
        {g != null && <div className={`self-start shrink-0 rounded-full px-2 py-0.5 text-sm font-bold ${g > DEAR_PCT ? "bg-red-100 text-red-700" : "bg-emerald-100 text-emerald-700"}`}>{g > 0 ? "+" : ""}{g}%</div>}
      </div>
      <div className="space-y-1.5">
        {bars.map((b, i) => {
          const row = (
            <div className="flex items-center gap-2 text-sm">
              <span className="w-24 shrink-0 truncate text-slate-600">{b.label}{b.url ? " ↗" : ""}</span>
              <div className="flex-1 h-4 bg-slate-100 rounded-full overflow-hidden"><div className={`h-full rounded-full ${b.tone}`} style={{ width: `${(b.price / max) * 100}%` }} /></div>
              <span className="w-14 shrink-0 text-right font-medium tabular-nums">{nz(b.price)}</span>
            </div>
          );
          return b.url ? (
            <a key={i} href={b.url} target="_blank" rel="noreferrer" className="block rounded-lg hover:bg-blue-50 -mx-1 px-1" title={b.tag}>{row}
              {b.tag && <div className="text-[11px] text-slate-400 pl-24 ml-2 -mt-0.5">{b.tag}</div>}</a>
          ) : <div key={i}>{row}</div>;
        })}
        {bars.length <= 1 && <p className="text-xs text-slate-400">还没找到别家卖同一台车</p>}
      </div>
      <div className="flex flex-wrap items-center gap-2 text-sm">
        {p.sold != null && <span className={`rounded-full px-2 py-0.5 ${p.sold ? "bg-blue-100 text-blue-800 font-semibold" : "bg-slate-100 text-slate-500"}`}>🛒 卖了 {p.sold} 台</span>}
        {p.watchers != null && <span className="rounded-full px-2 py-0.5 bg-slate-100 text-slate-600">👀 {p.watchers} 人收藏</span>}
        {p.margin_est_nzd != null && <span className={`rounded-full px-2 py-0.5 ${p.margin_est_nzd < 0 ? "bg-red-100 text-red-700" : "bg-slate-100 text-slate-700"}`}>毛利 {nz(p.margin_est_nzd)}</span>}
        <button onClick={editCost} className="rounded-full px-2 py-0.5 border border-slate-300 text-slate-600">
          进货 {p.cost_range ? `¥${p.cost_range[0]}–${p.cost_range[1]}` : p.cost_cny != null ? `¥${p.cost_cny}` : "填"}</button>
      </div>
      {open && (
        <div className="rounded-xl bg-slate-50 p-2 text-sm space-y-1">
          <div className="text-xs text-slate-500">货号来源（点开看别人的页面）</div>
          {p.ref_sources.length ? p.ref_sources.map((u) => u.startsWith("http")
            ? <a key={u} href={u} target="_blank" rel="noreferrer" className="block text-blue-600 hover:underline truncate">{host(u)} ↗</a>
            : <div key={u} className="text-slate-600">{u}</div>) : <div className="text-slate-400">还没有</div>}
          <button onClick={confirmRef} className="mt-1 px-2 py-0.5 rounded border border-slate-300 bg-white">按盒子确认货号</button>
        </div>
      )}
    </section>
  );
}

function Refs({ s, run }: { s: MarketReport; run: Run }) {
  const confirm = (product: string, current: string | null) => {
    const ref = prompt("盒子标签上的货号（比如 182805）", current ?? "");
    if (ref) run({ action: "ref", product_id: product, ref: ref.trim(), status: "confirmed", sources: ["盒子标签（页面确认）"] });
  };
  return (
    <Box title={`货号：已确认 ${s.refs.confirmed} · 待核对 ${s.refs.candidate} · 未知 ${s.refs.unknown}（拍盒子侧面标签，对着填）`}>
      <Table head={["车", "网上找到的货号", "状态", "来源 / 备注", ""]}>
        {s.missing_refs.map((m) => (
          <tr key={m.product} className="border-t border-slate-100 align-top">
            <td className="py-2 pr-3">{m.name}</td>
            <td className="pr-3">{m.ref ?? "—"}</td>
            <td className={`pr-3 ${m.status === "unknown" ? "text-red-600" : "text-amber-600"}`}>{REF_LABELS[m.status]}</td>
            <td className="pr-3 text-xs text-slate-500">
              {m.sources.map((u) => (u.startsWith("http") ? <a key={u} href={u} target="_blank" rel="noreferrer" className="block text-blue-600 hover:underline">{new URL(u).hostname}</a> : <div key={u}>{u}</div>))}
              {m.note ? <div>{m.note}</div> : null}
            </td>
            <td><button onClick={() => confirm(m.product, m.ref)} className="px-2 py-0.5 rounded border border-slate-300 whitespace-nowrap">按盒子确认</button></td>
          </tr>
        ))}
      </Table>
    </Box>
  );
}

function Demand({ s }: { s: MarketReport }) {
  const d = s.demand;
  if (!d) return <p className="text-sm text-slate-500">还没有需求数据：服务器每 30 分钟推一次（dt market push）。</p>;
  return (
    <>
      <Box title={`车系（浏览、访客、咨询看近 ${d.days} 天，成交看近 ${d.sales_days} 天；数字小，只看方向）`}>
        <Table head={["车系", "台数", "TM 浏览", "收藏", "收藏率", "成交", "每台成交", "网站访客", "咨询", "广告对话", "每对话成本"]}>
          {d.families.map((f) => (
            <tr key={f.family} className="border-t border-slate-100">
              <td className="py-2 pr-3 font-medium">{f.label}</td><td className="pr-3">{f.products}</td><td className="pr-3">{f.tm_views}</td>
              <td className="pr-3">{f.tm_watchers}</td><td className="pr-3">{f.watch_rate_pct == null ? "—" : `${f.watch_rate_pct}%`}</td>
              <td className="pr-3">{f.sold}</td><td className="pr-3">{f.sold_per_product ?? "—"}</td><td className="pr-3">{f.site_visitors}</td>
              <td className="pr-3">{f.messenger_starts}</td><td className="pr-3">{f.ad_conversations}</td><td>{f.cost_per_conversation == null ? "—" : `$${f.cost_per_conversation}`}</td>
            </tr>
          ))}
        </Table>
      </Box>
      <Box title="单台车">
        <Table head={["车", "车系", "成交", "TM 浏览", "收藏", "网站访客", "咨询", "广告对话"]}>
          {d.products.map((p) => (
            <tr key={p.product} className="border-t border-slate-100">
              <td className="py-2 pr-3">{p.name}</td><td className="pr-3 text-slate-500">{d.families.find((f) => f.family === p.family)?.label ?? p.family}</td>
              <td className="pr-3">{p.sold}</td><td className="pr-3">{p.tm_views}</td><td className="pr-3">{p.tm_watchers}</td>
              <td className="pr-3">{p.site_visitors}</td><td className="pr-3">{p.messenger_starts}</td><td>{p.ad_conversations}</td>
            </tr>
          ))}
        </Table>
      </Box>
    </>
  );
}

function Radar({ s, run }: { s: MarketReport; run: Run }) {
  return (
    <Box title={`我们还没卖的车（预估毛利 = 同车系我们现价中位数 − 进货价×汇率 − $${s.freight_est_nzd}，不是账本数字）`}>
      {s.radar.length === 0 ? <p className="text-sm text-slate-500">还没有候选：bot 每周五 09:00 找一次。</p> : (
        <Table head={["车", "货号", "车系", "海外", "同系我们卖", "进货价", "预估毛利", "状态", ""]}>
          {s.radar.map((c) => (
            <tr key={c.id} className={`border-t border-slate-100 ${c.status === "dropped" ? "text-slate-400" : ""}`}>
              <td className="py-2 pr-3"><a href={c.url} target="_blank" rel="noreferrer" className="text-blue-600 hover:underline">{c.brand} {c.name}</a>
                {c.release ? <span className="text-xs text-slate-400"> · {c.release}</span> : null}
                {c.why ? <div className="text-xs text-slate-500">{c.why}</div> : null}</td>
              <td className="pr-3">{c.ref}</td>
              <td className="pr-3">{c.family_label}</td>
              <td className="pr-3">{nz(c.overseas_nzd)}{c.overseas_nzd != null && !c.shipping_known ? "（不含运费）" : ""}</td>
              <td className="pr-3">{nz(c.family_our_median_price)}</td>
              <td className="pr-3">
                <button onClick={() => { const cny = prompt("进货价（人民币）", c.supplier_cny ? String(c.supplier_cny) : ""); if (cny) run({ action: "radar-cost", id: c.id, cny: Number(cny) }); }}
                  className="text-blue-600 hover:underline">{c.supplier_cny == null ? "填" : `¥${c.supplier_cny}`}</button></td>
              <td className="pr-3">{c.margin_est_nzd == null ? "—" : nz(c.margin_est_nzd)}</td>
              <td className="pr-3">{RADAR_LABELS[c.status]}</td>
              <td className="whitespace-nowrap space-x-1">
                <button onClick={() => run({ action: "radar-status", id: c.id, status: "kept" })} className="px-2 py-0.5 rounded bg-emerald-600 text-white">要</button>
                <button onClick={() => { const why = prompt("为什么不要？（可不填）"); if (why !== null) run({ action: "radar-status", id: c.id, status: "dropped", why }); }}
                  className="px-2 py-0.5 rounded border border-slate-300">不要</button>
              </td>
            </tr>
          ))}
        </Table>
      )}
    </Box>
  );
}

function Table({ head, children }: { head: string[]; children: React.ReactNode }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead><tr className="text-left text-slate-500">{head.map((h, i) => <th key={i} className="pb-2 pr-3 font-normal whitespace-nowrap">{h}</th>)}</tr></thead>
        <tbody>{children}</tbody>
      </table>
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
