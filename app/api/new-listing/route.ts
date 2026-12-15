import { NextRequest, NextResponse } from "next/server";
import { catalogData } from "@/lib/db";
import { FREIGHT_EST_NZD } from "@/lib/market";
import { loadProducts, nzdPerCny } from "@/lib/market-server";
import { Fields, listNewListings, saveNewListing, setNewListingStatus } from "@/lib/new-listings";
import { pushTokenMatches, sessionRole } from "@/lib/session";

export const maxDuration = 60;

// 上新 (/new): the team saves and submits a car step by step; AI reads the photos (百炼 qwen3-vl-plus, like the
// receipt and stock readers) and suggests the title and a few sentences; the price step shows what we ask for the same
// brand and the margin at a yuan cost. The driftae-ops server (Bearer METRICS_PUSH_TOKEN) takes the submitted ones
// (GET ?status=submitted) and says what became of them (action status).

// the model sometimes writes "null" / "N/A" as text for what it can't see
const str = (v: unknown, n: number) => (typeof v === "string" && v.trim() && !/^(null|none|n\/?a|unknown|未知|无)$/i.test(v.trim()) ? v.trim().slice(0, n) : null);
const num = (v: unknown) => (v === null || v === undefined || v === "" ? null : Number.isFinite(Number(v)) ? Math.round(Number(v) * 100) / 100 : null);
const median = (xs: number[]) => { if (!xs.length) return null; const s = [...xs].sort((a, b) => a - b), m = Math.floor(s.length / 2); return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

const READ =
  "这是一台 1:18 等比例模型车（或它的盒子、盒子侧面标签）的照片。只写照片上看得到的，看不出来的写 null，不要猜。" +
  "货号（ref）是盒子标签上厂家的编号（比如 Norev 的 6 位数 188315、Sun Star 的 4 位数 5521）。" +
  '只回 JSON：{"brand": "厂牌，如 Norev / Sun Star / KK Scale / GT Spirit", "model": "车型，英文，不含厂牌，如 Porsche 911 Turbo 3.3", ' +
  '"year": "年份或 null", "colour": "颜色，英文，如 Light Blue", "scale": "比例如 1:18", "ref": "货号或 null", ' +
  '"number": "赛车号码或 null", "detail": "一句英文：照片上看得到的特点（如 opening doors, rally livery #3 McRae）或 null", ' +
  '"sentences": "两三句英文，给 Trade Me 买家看：这台车是什么、为什么值得收藏；不写价格、库存、发货时间"}';

async function readPhotos(photos: string[]) {
  const res = await fetch(`https://${process.env.DASHSCOPE_WORKSPACE_ID}.cn-beijing.maas.aliyuncs.com/compatible-mode/v1/chat/completions`, {
    method: "POST",
    headers: { Authorization: `Bearer ${process.env.DASHSCOPE_API_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({ model: "qwen3-vl-plus", messages: [{ role: "user", content: [
      ...photos.slice(0, 4).map((url) => ({ type: "image_url", image_url: { url } })), { type: "text", text: READ }] }] }),
    signal: AbortSignal.timeout(45000),
  });
  if (!res.ok) throw new Error(`DashScope ${res.status}`);
  const text: string = (await res.json())?.choices?.[0]?.message?.content ?? "";
  const j = JSON.parse(text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1));
  const brand = str(j.brand, 40), model = str(j.model, 80), year = str(j.year, 4), colour = str(j.colour, 40);
  const scale = str(j.scale, 6) ?? "1:18", number = str(j.number, 4);
  const title = [brand, scale, model, number ? `#${number.replace(/^#/, "")}` : null, year, colour, "Diecast Model Car"].filter(Boolean).join(" ");
  return { brand, model, year, colour, scale, ref: str(j.ref, 20)?.replace(/\s+/g, "") ?? null, detail: str(j.detail, 200),
           title: title.length <= 80 ? title : title.replace(" Diecast Model Car", "").slice(0, 80), sentences: str(j.sentences, 600) };
}

async function priceHint(brand: string | null, costCny: number | null) {
  const [cat, products, rate] = await Promise.all([catalogData(), loadProducts(), nzdPerCny()]);
  const ours = new Map<string, number>();
  for (const s of cat.status) if (s.tm_price) ours.set(s.product_id, Number(s.tm_price));
  for (const p of cat.prices) if (p.price != null) ours.set(p.product_id, Number(p.price));
  const b = (brand ?? "").toLowerCase().replace(/\s+/g, "");
  const same = products.filter((p) => b && (p.brand ?? "").toLowerCase().replace(/\s+/g, "") === b).map((p) => ours.get(p.id)).filter((x): x is number => x != null);
  const all = Array.from(ours.values());
  const goods = costCny != null && rate ? Math.round(costCny * rate) : null;
  return { brand_median: median(same), brand_count: same.length, all_median: median(all), goods_nzd: goods,
           freight_est_nzd: FREIGHT_EST_NZD, nzd_per_cny: rate };
}

export async function GET(request: NextRequest) {
  const server = pushTokenMatches(request.headers.get("authorization"));
  if (!server && !sessionRole(request)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const p = new URL(request.url).searchParams;
  if (p.get("view") === "price") return NextResponse.json(await priceHint(str(p.get("brand"), 40), num(p.get("cost_cny"))));
  return NextResponse.json(await listNewListings(str(p.get("status"), 20) ?? undefined));
}

export async function POST(request: NextRequest) {
  const server = pushTokenMatches(request.headers.get("authorization"));
  const role = server ? null : sessionRole(request);
  if (!server && !role) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const b = await request.json().catch(() => ({}));

  if (b.action === "read") {
    if (!process.env.DASHSCOPE_API_KEY || !process.env.DASHSCOPE_WORKSPACE_ID) return NextResponse.json({ error: "读图还没配置好" }, { status: 500 });
    const photos = (Array.isArray(b.photos) ? b.photos : []).filter((u: unknown) => typeof u === "string" && u.startsWith("https://")).slice(0, 4);
    if (!photos.length) return NextResponse.json({ error: "先传照片" }, { status: 400 });
    for (let i = 0; i < 2; i++) {
      try { return NextResponse.json(await readPhotos(photos)); } catch (e) { console.error("new-listing read:", e); }
    }
    return NextResponse.json({ error: "AI 没看出来，请手填" }, { status: 502 });
  }

  if (b.action === "save" && !server) {
    const photos = (Array.isArray(b.photos) ? b.photos : []).filter((u: unknown) => typeof u === "string" && u.startsWith("https://") && u.length < 500).slice(0, 20);
    const f: Fields = { photos, brand: str(b.brand, 40), model: str(b.model, 80), year: str(b.year, 4), colour: str(b.colour, 40),
      scale: str(b.scale, 6), ref: str(b.ref, 20), title: str(b.title, 80), price: num(b.price), cost_cny: num(b.cost_cny), car_text: str(b.car_text, 1500) };
    if (b.submit) {
      const missing = [!photos.length && "照片", !f.title && "标题", !(f.price && f.price >= 50 && f.price <= 2000) && "价格（$50–2000）", !f.car_text && "描述"].filter(Boolean);
      if (missing.length) return NextResponse.json({ error: `还差：${missing.join("、")}` }, { status: 400 });
    }
    try {
      const id = await saveNewListing(num(b.id), f, String(role), Boolean(b.submit));
      return NextResponse.json({ success: true, id });
    } catch (e) {
      if (e instanceof Error && e.message === "ALREADY_SUBMITTED") return NextResponse.json({ error: "这台已经交上去了" }, { status: 409 });
      throw e;
    }
  }

  if (b.action === "status" && server) {
    const id = num(b.id), status = b.status;
    if (!id || !["requested", "listed", "failed", "draft"].includes(status)) return NextResponse.json({ error: "Need id, status" }, { status: 400 });
    await setNewListingStatus(id, status, str(b.note, 300), num(b.listing_id));
    return NextResponse.json({ success: true });
  }
  return NextResponse.json({ error: "action: read | save | status" }, { status: 400 });
}
