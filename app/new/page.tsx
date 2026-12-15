"use client";

import { useEffect, useState } from "react";
import { AuthGate } from "@/components/auth-gate";
import { Camera, Check, ChevronLeft, Loader2, Sparkles, X } from "lucide-react";

// 上新 (owner 2026-12-16: 上新卡片，大家都方便，聊天点了以后一步步引导图片 标题 价格 描述 也可以AI参考): five steps on
// one phone screen. AI reads the photos and fills the car, the title and a few sentences; the price step shows what we
// ask for the same brand and the margin. 交上去 hands it to the bot, which checks it with Trade Me and posts a 上新
// card in brain: nothing goes on Trade Me before someone taps 上新 there.

type Draft = {
  id: number | null; photos: string[]; brand: string; model: string; year: string; colour: string; scale: string; ref: string;
  title: string; price: string; cost_cny: string; car_text: string;
};
type Saved = { id: number; status: string; title: string | null; photos: string[]; note: string | null; listing_id: number | null; by: string; updated_at: string;
  brand: string | null; model: string | null; year: string | null; colour: string | null; scale: string | null; ref: string | null;
  price: number | null; cost_cny: number | null; car_text: string | null };
type Hint = { brand_median: number | null; brand_count: number; all_median: number | null; goods_nzd: number | null; freight_est_nzd: number };

const EMPTY: Draft = { id: null, photos: [], brand: "", model: "", year: "", colour: "", scale: "1:18", ref: "", title: "", price: "", cost_cny: "", car_text: "" };
const STEPS = ["照片", "车的信息", "标题", "价格", "描述", "看一遍"];
const STATUS: Record<string, string> = { draft: "草稿", submitted: "已交给 bot", requested: "等上新确认", listed: "已上架", failed: "没成功" };
const MAX_SIDE = 2048;

async function cleanJpeg(file: File): Promise<Blob> {   // no EXIF (GPS), upright, ≤ 2048 px — same as /photos
  let bitmap: ImageBitmap;
  try { bitmap = await createImageBitmap(file, { imageOrientation: "from-image" }); }
  catch { throw new Error("这个格式打不开（比如 HEIC），请选 JPEG"); }
  const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const blob = await new Promise<Blob | null>((ok) => canvas.toBlob(ok, "image/jpeg", 0.88));
  if (!blob) throw new Error("图片处理失败");
  return blob;
}

export default function NewListingPage() {
  return <AuthGate allow="any"><Wizard /></AuthGate>;
}

function Wizard() {
  const [d, setD] = useState<Draft>(EMPTY);
  const [step, setStep] = useState(0);
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [hint, setHint] = useState<Hint | null>(null);
  const [saved, setSaved] = useState<Saved[]>([]);
  const [done, setDone] = useState(false);
  const set = (k: keyof Draft, v: string | string[]) => setD((x) => ({ ...x, [k]: v }));
  const loadSaved = () => fetch("/api/new-listing", { cache: "no-store" }).then((r) => (r.ok ? r.json() : [])).then(setSaved).catch(() => {});
  useEffect(() => { loadSaved(); }, []);
  useEffect(() => {
    if (step !== 3) return;
    const q = new URLSearchParams({ view: "price", brand: d.brand, ...(d.cost_cny ? { cost_cny: d.cost_cny } : {}) });
    fetch(`/api/new-listing?${q}`).then((r) => (r.ok ? r.json() : null)).then(setHint).catch(() => {});
  }, [step, d.brand, d.cost_cny]);

  async function addPhotos(files: FileList | null) {
    if (!files?.length) return;
    setBusy("传照片中…"); setErr(null);
    try {
      for (const f of Array.from(files).slice(0, 20 - d.photos.length)) {
        const blob = await cleanJpeg(f);
        const pre = await fetch("/api/uploads", { method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "presign", productId: "new-listing" }) }).then((r) => r.json());
        if (!pre.uploadUrl) throw new Error(pre.error || "签名失败");
        const put = await fetch(pre.uploadUrl, { method: "PUT", headers: { "Content-Type": "image/jpeg" }, body: blob });
        if (!put.ok) throw new Error(`上传失败（${put.status}）`);
        setD((x) => ({ ...x, photos: [...x.photos, pre.publicUrl] }));
      }
    } catch (e) { setErr(e instanceof Error ? e.message : String(e)); }
    setBusy(null);
  }

  async function aiRead() {
    setBusy("AI 在看照片…（10–30 秒）"); setErr(null);
    const r = await fetch("/api/new-listing", { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "read", photos: d.photos }) });
    const j = await r.json().catch(() => ({}));
    setBusy(null);
    if (!r.ok) { setErr(j.error || "AI 没看出来，请手填"); return; }
    setD((x) => ({ ...x, brand: x.brand || j.brand || "", model: x.model || j.model || "", year: x.year || j.year || "",
      colour: x.colour || j.colour || "", scale: j.scale || x.scale, ref: x.ref || j.ref || "", title: x.title || j.title || "",
      car_text: x.car_text || [j.sentences, j.detail ? `Detail: ${j.detail}` : null].filter(Boolean).join("\n\n") }));
  }

  async function save(submit: boolean) {
    setBusy(submit ? "交上去…" : "保存…"); setErr(null);
    const r = await fetch("/api/new-listing", { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "save", submit, ...d }) });
    const j = await r.json().catch(() => ({}));
    setBusy(null);
    if (!r.ok) { setErr(j.error || "没保存上"); return; }
    setD((x) => ({ ...x, id: j.id }));
    loadSaved();
    if (submit) setDone(true);
  }

  const specs = [["Brand", d.brand], ["Scale", d.scale], ["Model", d.model], ["Year", d.year], ["Colour", d.colour]]
    .filter(([, v]) => v).map(([k, v]) => `${k}: ${v}`).join("\n");
  const price = Number(d.price) || 0;
  const margin = hint?.goods_nzd != null && price ? Math.round(price - hint.goods_nzd - hint.freight_est_nzd) : null;
  const canNext = [d.photos.length > 0, Boolean(d.model), d.title.length > 0 && d.title.length <= 80, price >= 50 && price <= 2000, d.car_text.trim().length > 0, true][step];
  const input = "w-full rounded-xl border border-slate-300 px-3 py-2.5 text-base bg-white";

  if (done) return (
    <Shell>
      <div className="rounded-3xl bg-white p-6 text-center space-y-3 shadow-sm">
        <div className="text-5xl">✅</div>
        <h2 className="text-xl font-bold">交给 bot 了</h2>
        <p className="text-slate-600">几分钟内 brain 群里会出现一张「上新」卡（Trade Me 收多少费也写在上面）。点「上新」才会真的上架。</p>
        <button onClick={() => { setD(EMPTY); setStep(0); setDone(false); }} className="mt-2 rounded-full bg-slate-900 text-white px-5 py-2.5">再上一台</button>
      </div>
      <SavedList saved={saved} open={() => {}} />
    </Shell>
  );

  return (
    <Shell>
      <div className="flex items-center gap-1">
        {STEPS.map((s, i) => (
          <button key={s} onClick={() => i < step && setStep(i)} className="flex-1 text-center">
            <div className={`h-1.5 rounded-full ${i <= step ? "bg-orange-600" : "bg-slate-200"}`} />
            <div className={`text-[11px] mt-1 ${i === step ? "text-slate-900 font-semibold" : "text-slate-400"}`}>{s}</div>
          </button>
        ))}
      </div>

      <section className="rounded-3xl bg-white p-4 shadow-sm space-y-4">
        {step === 0 && (<>
          <h2 className="text-lg font-bold">📸 先传照片</h2>
          <p className="text-sm text-slate-500">第一张是封面。拍一张盒子侧面的标签，AI 能读出货号。不要用带中文或价格的截图。</p>
          <div className="grid grid-cols-3 gap-2">
            {d.photos.map((u, i) => (
              <div key={u} className="relative aspect-square">
                <img src={u} alt="" className="w-full h-full object-cover rounded-xl" />
                {i === 0 && <span className="absolute left-1 top-1 rounded bg-black/60 text-white text-[10px] px-1">封面</span>}
                <button onClick={() => set("photos", d.photos.filter((x) => x !== u))} className="absolute right-1 top-1 rounded-full bg-black/60 text-white p-0.5"><X className="w-4 h-4" /></button>
                {i > 0 && <button onClick={() => set("photos", [u, ...d.photos.filter((x) => x !== u)])} className="absolute left-1 bottom-1 rounded bg-white/90 text-[10px] px-1">设为封面</button>}
              </div>
            ))}
            <label className="aspect-square rounded-xl border-2 border-dashed border-slate-300 flex flex-col items-center justify-center text-slate-500 cursor-pointer">
              <Camera className="w-7 h-7" /><span className="text-xs mt-1">加照片</span>
              <input type="file" accept="image/*" multiple className="hidden" onChange={(e) => addPhotos(e.target.files)} />
            </label>
          </div>
        </>)}

        {step === 1 && (<>
          <h2 className="text-lg font-bold">🚗 这是哪台车</h2>
          <button onClick={aiRead} disabled={!!busy} className="w-full rounded-2xl bg-orange-600 text-white py-3 font-semibold flex items-center justify-center gap-2">
            <Sparkles className="w-5 h-5" />AI 看照片帮我填</button>
          <p className="text-xs text-slate-500">AI 只填空着的格子，填完你再看一眼对不对。</p>
          {([["brand", "品牌", "Norev / Sun Star / KK Scale"], ["model", "车型（英文）", "Porsche 911 Turbo 3.3"], ["year", "年份", "1980"],
             ["colour", "颜色（英文）", "Light Blue"], ["scale", "比例", "1:18"], ["ref", "货号（盒子标签上）", "188315"]] as const).map(([k, label, ph]) => (
            <label key={k} className="block"><span className="text-sm text-slate-600">{label}</span>
              <input value={d[k]} onChange={(e) => set(k, e.target.value)} placeholder={ph} className={input} /></label>
          ))}
        </>)}

        {step === 2 && (<>
          <h2 className="text-lg font-bold">🏷 标题</h2>
          <p className="text-sm text-slate-500">买家在 Trade Me 搜的就是这些字：品牌、比例、车型、年份、颜色。英文，最多 80 个字符。</p>
          <textarea value={d.title} onChange={(e) => set("title", e.target.value)} rows={3} className={input} />
          <div className={`text-right text-sm ${d.title.length > 80 ? "text-red-600" : "text-slate-400"}`}>{d.title.length}/80</div>
          {!d.title && <button onClick={() => set("title", [d.brand, d.scale, d.model, d.year, d.colour, "Diecast Model Car"].filter(Boolean).join(" ").slice(0, 80))}
            className="rounded-full border border-slate-300 px-3 py-1 text-sm">用上一步的信息拼一个</button>}
        </>)}

        {step === 3 && (<>
          <h2 className="text-lg font-bold">💰 价格</h2>
          <div className="grid grid-cols-2 gap-3">
            <label className="block"><span className="text-sm text-slate-600">Trade Me 卖价（纽币）</span>
              <input inputMode="decimal" value={d.price} onChange={(e) => set("price", e.target.value)} placeholder="259" className={input} /></label>
            <label className="block"><span className="text-sm text-slate-600">进货价（人民币，可不填）</span>
              <input inputMode="decimal" value={d.cost_cny} onChange={(e) => set("cost_cny", e.target.value)} placeholder="380" className={input} /></label>
          </div>
          <div className="rounded-2xl bg-slate-50 p-3 text-sm space-y-1.5">
            <div className="font-semibold text-slate-700">参考</div>
            {hint?.brand_median != null && <button onClick={() => set("price", String(hint.brand_median))} className="block text-left">
              🏷 我们卖的 {d.brand} 一般是 <b>${hint.brand_median}</b>（{hint.brand_count} 台的中间价）<span className="text-blue-600"> 用这个</span></button>}
            {hint?.brand_median == null && hint?.all_median != null && <button onClick={() => set("price", String(hint.all_median))} className="block text-left">
              🏷 我们所有车的中间价 <b>${hint.all_median}</b><span className="text-blue-600"> 用这个</span></button>}
            {hint?.goods_nzd != null && <div>📦 进货约 ${hint.goods_nzd} + 运费估 ${hint.freight_est_nzd}</div>}
            {margin != null && <div className={margin < 0 ? "text-red-600 font-semibold" : "text-emerald-700 font-semibold"}>毛利估计 ${margin}（还没扣 Trade Me 费）</div>}
            <div className="text-slate-400">别家卖多少：上架后在「比价」里看</div>
          </div>
        </>)}

        {step === 4 && (<>
          <h2 className="text-lg font-bold">📝 描述</h2>
          <p className="text-sm text-slate-500">写这台车本身（英文）。下面的车辆参数和结尾的固定模版（含「2–3 周到货」）会自动加上，不用写。</p>
          <textarea value={d.car_text} onChange={(e) => set("car_text", e.target.value)} rows={7} className={input} />
          {!d.car_text && d.photos.length > 0 && <button onClick={aiRead} className="rounded-full border border-slate-300 px-3 py-1 text-sm flex items-center gap-1"><Sparkles className="w-4 h-4" />让 AI 写几句</button>}
          <pre className="whitespace-pre-wrap text-xs text-slate-500 bg-slate-50 rounded-xl p-3">{specs || "（车辆参数）"}{"\n\n"}+ 固定模版结尾</pre>
        </>)}

        {step === 5 && (<>
          <h2 className="text-lg font-bold">👀 看一遍</h2>
          <div className="rounded-2xl border border-slate-200 overflow-hidden">
            {d.photos[0] && <img src={d.photos[0]} alt="" className="w-full aspect-[4/3] object-cover" />}
            <div className="p-3 space-y-2">
              <div className="font-semibold">{d.title}</div>
              <div className="text-2xl font-bold">${d.price}</div>
              <div className="text-xs text-slate-500">{d.photos.length} 张照片 · {d.ref ? `货号 ${d.ref}` : "没有货号"}{margin != null ? ` · 毛利估 $${margin}` : ""}</div>
              <pre className="whitespace-pre-wrap text-sm text-slate-700">{d.car_text}{"\n\n"}{specs}</pre>
            </div>
          </div>
          <p className="text-sm text-slate-500">交上去以后，bot 会先让 Trade Me 检查一遍，然后在 brain 发「上新」卡。点卡上的「上新」才会上架。</p>
        </>)}

        {err && <div className="rounded-xl bg-red-50 text-red-700 px-3 py-2 text-sm">{err}</div>}
        {busy && <div className="flex items-center gap-2 text-sm text-slate-600"><Loader2 className="w-4 h-4 animate-spin" />{busy}</div>}

        <div className="flex gap-2 pt-1">
          {step > 0 && <button onClick={() => setStep(step - 1)} className="rounded-2xl border border-slate-300 px-4 py-3"><ChevronLeft className="w-5 h-5" /></button>}
          {step < 5
            ? <button onClick={() => { save(false); setStep(step + 1); }} disabled={!canNext || !!busy}
                className="flex-1 rounded-2xl bg-slate-900 text-white py-3 font-semibold disabled:opacity-30">下一步</button>
            : <button onClick={() => save(true)} disabled={!!busy} className="flex-1 rounded-2xl bg-orange-600 text-white py-3 font-semibold flex items-center justify-center gap-2">
                <Check className="w-5 h-5" />交上去</button>}
        </div>
      </section>
      <SavedList saved={saved} open={(s) => { setD({ id: s.id, photos: s.photos, brand: s.brand ?? "", model: s.model ?? "", year: s.year ?? "", colour: s.colour ?? "",
        scale: s.scale ?? "1:18", ref: s.ref ?? "", title: s.title ?? "", price: s.price != null ? String(s.price) : "",
        cost_cny: s.cost_cny != null ? String(s.cost_cny) : "", car_text: s.car_text ?? "" }); setStep(0); }} />
    </Shell>
  );
}

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-screen bg-[#f6f3ee]">
      <div className="max-w-md mx-auto p-4 space-y-4">
        <h1 className="text-2xl font-bold text-slate-900">上新</h1>
        {children}
      </div>
    </div>
  );
}

function SavedList({ saved, open }: { saved: Saved[]; open: (s: Saved) => void }) {
  if (!saved.length) return null;
  return (
    <section className="rounded-3xl bg-white p-4 shadow-sm">
      <h2 className="font-semibold mb-2">最近的</h2>
      <ul className="space-y-2">
        {saved.slice(0, 10).map((s) => (
          <li key={s.id} className="flex items-center gap-3">
            {s.photos[0] ? <img src={s.photos[0]} alt="" className="w-12 h-12 rounded-lg object-cover" /> : <div className="w-12 h-12 rounded-lg bg-slate-100" />}
            <div className="min-w-0 flex-1">
              <div className="text-sm truncate">{s.title || "（没标题）"}</div>
              <div className="text-xs text-slate-500">{STATUS[s.status] ?? s.status} · {s.by}{s.note ? ` · ${s.note}` : ""}</div>
            </div>
            {s.listing_id ? <a href={`https://www.trademe.co.nz/a/${s.listing_id}`} target="_blank" rel="noreferrer" className="text-sm text-blue-600">看 ↗</a>
              : (s.status === "draft" || s.status === "failed") ? <button onClick={() => open(s)} className="text-sm text-blue-600">接着填</button> : null}
          </li>
        ))}
      </ul>
    </section>
  );
}
