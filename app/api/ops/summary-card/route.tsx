import { NextRequest, NextResponse } from "next/server";
import { ImageResponse } from "next/og";
import { getKvClient } from "@/lib/kv";
import { loadBooks, loadStockReport } from "@/lib/books-server";
import { titleKey } from "@/lib/market";
import { loadMarketReport, nzdPerCny } from "@/lib/market-server";
import { isAuthenticated, pushTokenMatches } from "@/lib/session";

// 总览 (owner 2026-11-07: 一个图解决一个问题，总览就是整体的利润情况): ?part=business is one thing, the profit of all time from
// the books, with ad money as one cost, and every sale with its photo and profit. Ad detail, ranks, stock and who's waiting are their own cards.
// ?part=cars (在售) is every live car with its photo (Trade Me's first photo, from the snapshot). Ads and Trade Me come from the
// ops snapshot driftae-ops pushes every 30 min (`dt dashboard --push`). `dt ops card` saves it, the bot sends it.
export const dynamic = "force-dynamic";
export const maxDuration = 60;   // ?part=cars fetches ~45 photos and renders a tall picture: past the default limit it timed out (2026-12-16)

type CarRef = { label?: string; product?: string | null; photo?: string | null };
type Brief = CarRef & { listing_id: number; title: string; price: number | null; views: number; watchers: number };
type Snap = {
  built?: string;
  tm_other_fees?: number;   // `dt dashboard`: Trade Me's account ledger, what isn't a success fee (Gallery, courier booking…): on no sale
  order_photos?: Record<string, string | null>;   // `dt dashboard`: each sale's car photo, by order id
  ads?: { ad: string; window: string; status: string; spend: number; conversations: number; impressions: number }[];
  tm_summary?: {
    video_usual?: number | null;   // what one of our videos usually gets (median plays)
    live: number; new_views: number; new_watchers: number; top_watched: Brief[];
    new: (CarRef & { title: string; days_live: number; views: number; watchers: number })[];
    slow: (CarRef & { title: string; days_on_trademe: number; views: number })[]; ending_7d_no_watchers: number;
    // from `trademe stats` (listings.json): live listings with the most watchers, and 7-day views/watchers per car family
    watch_top?: (CarRef & { title: string; price?: number | null; views: number; watchers: number; watch_rate_pct: number | null;
      listing_id?: number; rank?: number | null; rank_q?: string | null; no_relist?: boolean;
      // its videos of the last 90 days that went out, newest first, with the plays Meta gives (null: no answer)
      videos?: { day: string; views: { facebook?: number | null; instagram?: number | null }; watch?: string | null; image?: string | null }[] })[];   // rank: its best Trade Me search position today, for the word rank_q
    families?: { label: string; listings: number; new_views: number; new_watchers: number; watch_rate_pct: number | null }[];
  };
};

const W = 1080, PAD = 44, MAX_H = 12000;   // dt cuts the card into small pictures for WeChat, so this only guards rendering (6000 dropped 14 of 46 cars)
const C = { bg: "#111318", card: "#1b1f27", text: "#f0f2f5", muted: "#9aa3ae", green: "#58ca84", red: "#e86060", amber: "#f3ba4e", line: "#2a2f39" };
const money = (n: number) => `${n < 0 ? "−" : ""}$${Math.abs(n).toLocaleString("en-NZ", { maximumFractionDigits: 0 })}`;
const nzTime = (iso: string) =>
  new Date(iso).toLocaleString("zh-CN", { timeZone: "Pacific/Auckland", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false });

async function font(text: string, weight: number) {
  const chars = Array.from(new Set(Array.from(text))).join("");
  const css = await (await fetch(`https://fonts.googleapis.com/css2?family=Noto+Sans+SC:wght@${weight}&text=${encodeURIComponent(chars)}`)).text();
  const url = css.match(/src: url\((.+?)\) format\('(opentype|truetype)'\)/)?.[1];
  if (!url) throw new Error("font");
  return (await fetch(url)).arrayBuffer();
}

type Kpi = [string, string, string?];
type Line = [string, string?, (string | null)?, string?];   // left, right, photo, second line under the left text
// photos only from where our cars' photos live (Trade Me's CDN, our R2 bucket), as /api/trademe/listing-card
const photoOk = (u?: string | null) => !!u && (/^https:\/\/([\w-]+\.)*(tmcdn\.co\.nz|r2\.dev)\//.test(u) || u.startsWith("data:image/"));
const PHOTO_W = 96, PHOTO_H = 72, ROW_PHOTO = 84;
type Block = { title: string; kpis: Kpi[]; lines: Line[]; empty?: string; note?: string; cut?: number };

// A row's left text wraps (up to two lines) instead of being cut; the card's height has to be known up front, so the
// rows are measured roughly: CJK and full-width ≈ 1 em, Latin ≈ 0.6 em (a little generous, so a row never wraps unplanned) at 21px, inside 1080 − margins − the right text.
const FS = 21, ROW1 = 40, ROW_EXTRA = 28;
const ems = (t: string) => Array.from(t).reduce((n, ch) => n + (ch.charCodeAt(0) > 0x2e7f ? 1 : 0.6), 0);
const leftEms = (right?: string, photo?: boolean) =>
  (W - 2 * PAD - 48 - (right ? ems(right) * FS + 16 : 0) - (photo ? PHOTO_W + 14 : 0)) / FS;
function wrap([l, r, p, sub]: Line): Line {
  // with a second line the name gets one line only
  const ph = photoOk(p) ? p : null, room = leftEms(r, !!ph) * (sub ? 0.95 : 1.8);
  if (ems(l) <= room) return [l, r, ph, sub];
  let out = "", n = 0;
  for (const ch of Array.from(l)) { n += ems(ch); if (n > room) break; out += ch; }
  return [out + "…", r, ph, sub];
}
const rowH = ([l, r, p, sub]: Line) => (sub ? ROW_PHOTO + 6 : p ? ROW_PHOTO : ems(l) > leftEms(r) * 0.9 ? ROW1 + ROW_EXTRA : ROW1);
const carName = (c: CarRef & { title: string }) => c.label || c.title;

// A photo that can't be fetched would fail the whole picture, so every photo is fetched first (a few seconds at most) and
// passed in as data; a row whose photo didn't come back just has no photo.
async function inline(url: string): Promise<string | null> {
  try {
    const r = await fetch(url, { headers: { "User-Agent": "Mozilla/5.0 (driftae-ledger)" }, signal: AbortSignal.timeout(6000) });
    const type = r.headers.get("content-type") ?? "";
    if (!r.ok || !/^image\/(jpeg|png)/.test(type)) return null;
    const buf = Buffer.from(await r.arrayBuffer());
    if (buf.length > 250_000) return null;   // a row photo is 96×72: one huge original made the 在售 picture (45 cars) take over a minute to render
    return `data:${type.split(";")[0]};base64,${buf.toString("base64")}`;
  } catch {
    return null;
  }
}

export async function GET(request: NextRequest) {
  if (!isAuthenticated(request) && !pushTokenMatches(request.headers.get("authorization"))) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const part = request.nextUrl.searchParams.get("part") === "cars" ? "cars" : "business";
  const [books, stock, snap, market] = await Promise.all([loadBooks(), loadStockReport(), getKvClient().get("ops:metrics"),
    part === "cars" ? loadMarketReport().catch(() => null) : null]);
  // 进货价 / 售价 / 毛利 per live car (owner 2026-11-05): the market report's own numbers for the listing's product —
  // cost = the report's goods cost (entered 进货价, else the RMB in the photo folder name) at today's rate, margin = the
  // report's estimate (after its freight guess). Neither, or the listing isn't one of our catalogue products: 成本缺.
  const priceOf = new Map((market?.products ?? []).map((p) => [p.product, p] as const));
  const money0 = (n: number) => `$${Math.round(n)}`;
  // 预估毛利 (owner 2026-12-16: 每个有个预估空运门到门按65来算？有一个比较大的…按100算): what the listing asks, less Trade Me's
  // fees at the share they took of the sales so far, the goods cost (a range at its high end), and air freight door to door:
  // $65 a car, $100 for a 1:12 (the big ones). The shipping the buyer pays isn't counted, so it errs low.
  const doneSales = books.lines.filter((l) => l.complete && !l.returned);
  const takenIn = doneSales.reduce((t, l) => t + l.price + l.shipping, 0);
  const feePct = takenIn ? doneSales.reduce((t, l) => t + l.fee, 0) / takenIn : 0.12;
  const freightFor = (title?: string | null) => (/\b1[:/]12\b/.test(title ?? "") ? 100 : 65);
  // A car sold before has its 进货价 in the books even when the catalogue has none (owner 2026-12-16: 怎么可能出现卖过，还缺
  // 成本的): the latest sale whose title's every word is in this listing's (spaces and signs left out, so "450 SL" finds
  // "450SL"), at that sale's rate.
  const squash = (t: string) => t.toLowerCase().replace(/[^a-z0-9]/g, "");
  const soldCost = (title?: string | null) => {
    const hay = squash(title ?? "");
    if (!hay) return null;
    const hit = books.lines.filter((l) => !l.returned && l.purchase > 0).sort((a, b) => b.dateSold.localeCompare(a.dateSold)).find((l) => {
        const words = l.model.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
        return words.length >= 3 && words.every((w) => hay.includes(w));
      });
    return hit ? hit.purchase : null;
  };
  // a 进货价 entered on a live car the catalogue doesn't have (💰 on its row) is kept by its title
  const rate = part === "cars" ? await nzdPerCny() : null;   // NZ$ per ¥1
  const titleCost = (title?: string | null) => {
    const c = market?.title_costs?.[titleKey(title) ?? ""];
    return c && rate ? Math.round(c.cost_cny * rate) : null;
  };
  const goodsCost = (product?: string | null, title?: string | null) => {
    const p = product ? priceOf.get(product) : undefined;
    return p?.goods_cost_nzd ?? titleCost(title) ?? soldCost(title ?? p?.name);
  };
  const estimate = (product?: string | null, listed?: number | null, title?: string | null) => {
    const p = product ? priceOf.get(product) : undefined;
    const price = listed ?? p?.our_price ?? null;
    const cost = goodsCost(product, title);
    return price == null || cost == null ? null : price * (1 - feePct) - cost - freightFor(title ?? p?.name);
  };
  // 售价 = what the listing really asks (the report's our_price misses relisted cars)
  const costLine = (product?: string | null, listed?: number | null, title?: string | null) => {
    const p = product ? priceOf.get(product) : undefined;
    const price = listed ?? p?.our_price ?? null;
    const sale = price != null ? `售价 ${money0(price)}` : null;
    const cost = goodsCost(product, title);
    if (cost == null) return ["成本缺", sale].filter(Boolean).join(" · ");
    const est = estimate(product, listed, title);
    return [`进货 ${money0(cost)}`, sale, est != null ? `预估毛利 ${money0(est)}` : null].filter(Boolean).join(" · ");
  };
  const s = (snap ?? {}) as Snap;
  const now = new Date();

  // 利润表, all time: only sales whose costs are all in have a real profit, so the others are shown apart and not counted.
  // Ad money is every ad's whole history; none of it is left out for the sales not counted yet, so the profit is on the low side.
  const sum = (ls: typeof books.lines, f: (l: (typeof books.lines)[number]) => number) => ls.reduce((t, l) => t + f(l), 0);
  const done = books.lines.filter((l) => l.complete && !l.returned), back = books.lines.filter((l) => l.returned), open = books.lines.filter((l) => !l.complete);
  const adSpend = (s.ads ?? []).filter((a) => a.window === "lifetime").reduce((t, a) => t + (a.spend || 0), 0);
  const otherFees = s.tm_other_fees ?? 0;
  const profit = sum(done, (l) => l.gp) - adSpend - otherFees;
  const first = books.lines.map((l) => l.dateSold).filter(Boolean).sort()[0];
  const photo = (l: (typeof books.lines)[number]) => s.order_photos?.[l.orderId] ?? null;
  const backRows = back.map((l) => [l.model, "退货，不算利润", photo(l),
    `${l.dateSold.slice(5, 10)} · 成本 ${money(stock.items.find((i) => i.id === l.stockId)?.landedCost ?? 0)} 进了库存 · 卖掉后算差额`] as Line);
  const profitB: Block = { title: `利润表（${first ? `${first.slice(0, 10)} 第一单起，` : ""}算清的 ${done.length} 单）`, kpis: [], lines: [
    ["收入（售价 + 收的运费）", money(sum(done, (l) => l.price + l.shipping))],
    ["车的进货价", money(-sum(done, (l) => l.purchase))],
    ["空运费", money(-sum(done, (l) => l.air))],
    ["快递费", money(-sum(done, (l) => l.courier))],
    ["Trade Me 费用", money(-sum(done, (l) => l.fee))],
    ["广告费", money(-adSpend)],
    ["Trade Me 刊登费等（不在单上）", money(-otherFees)],
    ["利润", money(profit)],
  ] };
  // every sale with its photo (owner 2026-11-07); the profit of one car is before ads, which aren't per car
  const carsB: Block = { title: "每台车赚了多少", kpis: [], note: "这里还没扣广告费和刊登费，它们在上面的表里一起扣。",
    lines: done.map((l) => [l.model, `${l.gp < 0 ? "亏" : "赚"} ${money(Math.abs(l.gp))}`, photo(l),
      `${l.dateSold.slice(5, 10)} · 卖 ${money(l.price + l.shipping)} · 进货 ${money(l.purchase)} · 空运 ${money(l.air)}${l.courier ? ` · 快递 ${money(l.courier)}` : ""} · 费 ${money(l.fee)}`] as Line).concat(backRows) };
  const openB: Block = { title: `还没算进去（${open.length} 单，收入 ${money(sum(open, (l) => l.price + l.shipping))}）`, kpis: [],
    lines: open.map((l) => [l.model, money(l.price + l.shipping), photo(l), `成本缺：${l.missing.join("、")} · ${l.dateSold.slice(5, 10)}`] as Line),
    empty: "每一单的成本都填完了" };

  // Trade Me
  const tm = s.tm_summary;
  const trademe: Block = { title: "Trade Me", kpis: tm ? [["在架", `${tm.live} 件`], ["7 天新浏览", `${tm.new_views}`], ["7 天新关注", `${tm.new_watchers}`, C.green],
      ["快到期没人关注", `${tm.ending_7d_no_watchers}`, tm.ending_7d_no_watchers ? C.amber : undefined]] : [],
    lines: [], empty: tm ? undefined : "Trade Me 数据还没推过来" };

  // 关注量: the numbers `trademe stats` wrote into the snapshot (listings.json), shown as they are
  const pctText = (v: number | null | undefined) => (v == null ? "—" : `${v}%`);
  // every live listing (owner 2026-11-03 "trademe 的 33 个没有啊"), most watched first; the snapshot carries all of them
  const watchB: Block = { title: `在架的每一台（${tm?.watch_top?.length ?? 0} 件，按关注排）`, kpis: [],
    lines: tm ? (tm.watch_top ?? []).map((b) => [carName(b), `浏览 ${b.views} · 关注 ${b.watchers} · 收藏率 ${pctText(b.watch_rate_pct)}`, b.photo,
      costLine(b.product, b.price, b.title)] as Line) : [],
    empty: "关注量数据还没推过来" };
  // 进货价还缺哪些 (owner 2026-11-05 "你记着总览车图都标里面"): every catalogue car without an entered 进货价, so the
  // gap shrinks on the picture as the team fills it (bot: 「<车> 进货价 ¥N」, or the 商品与价格 page)
  const noCost = (market?.products ?? []).filter((p) => p.cost_cny == null && soldCost(p.name) == null);
  const costB: Block = { title: "进货价还缺哪些", kpis: market ? [["已填", `${(market.products.length - noCost.length)} 台`, C.green],
      ["还缺", `${noCost.length} 台`, noCost.length ? C.amber : C.green]] : [],
    // names only, three to a row: the cars picture is already near WeChat's height limit
    lines: Array.from({ length: Math.ceil(noCost.length / 3) }, (_, i) => [noCost.slice(i * 3, i * 3 + 3)
      .map((p) => p.name.replace(/^(NOREV|Sun Star|KK Scale|WERK83|Quartzo)\s+/i, "")).join("  ·  ")] as Line),
    empty: market ? "全部都有进货价了" : "无数据（市场模块没读到）",
    note: noCost.length ? "补：跟 bot 说「车名 进货价 ¥N」，或发进货单照片" : undefined };
  const carTodo = tm?.ending_7d_no_watchers ? [`${tm.ending_7d_no_watchers} 件快到期没人关注`] : [];
  const verdict = part === "cars" ? (carTodo.length ? `要人处理：${carTodo[0]}` : "在售的车今天没有要处理的")
    : `到现在一共${profit < 0 ? "亏" : "赚"} ${money(Math.abs(profit))}`;
  const verdictColor = part === "cars" ? (carTodo.length ? C.amber : C.green) : profit < 0 ? C.red : C.green;

  // one command, one set of pictures (owner 2026-11-06): 比价, 新品, 哪类车好卖, 新上架 and 没人关注 are their own cards
  const blocks = part === "cars" ? [trademe, watchB, costB] : [profitB, carsB, openB];
  const title = part === "cars" ? "DRIFTAE 在售" : "DRIFTAE 总览";
  // ?format=brain (owner 2026-12-12: 图片卡更不上了，都要改成交互式样的程序): the same blocks as brain's report card, each a
  // list in the card (photo, name, number), the numbers on top; `dt ops card` leaves it beside the pictures
  if (request.nextUrl.searchParams.get("format") === "brain") {
    // 在售 in brain (owner 2026-12-16: 图片这个也没有啊…预估毛利…可以按照不同的排名 收藏 和历史销量): every live car on its
    // own row with its photo and 预估毛利, three ways round — most watched, best search position, most sold before; the
    // cars still without 进货价 behind 「还缺」, each opening 商品与价格 at that car (a range can go in there)
    type Act = { ref: string; buttons: { key: string; label: string; confirm?: string; options?: { value: string; label: string }[] }[] };
    type BrainRow = { label: string; value?: string; sub?: string; image?: string; link?: string; flag?: boolean; act?: Act; more?: More };
    type More = { note?: string; bars: { label: string; value: number; of: number; text?: string }[]; items: { label: string; value?: string; sub?: string; image?: string; link?: string }[] };
    const cut = (t: string | null | undefined, n: number) => (t ?? "").slice(0, n);
    const brainRow = (label: string, value?: string | null, image?: string | null, sub?: string | null, link?: string, flag?: boolean): BrainRow => ({
      label: cut(label, 60) || "—", ...(value ? { value: cut(value, 20) } : {}), ...(sub ? { sub: cut(sub, 60) } : {}),
      ...(image && image.startsWith("https://") && image.length <= 300 ? { image } : {}), ...(link ? { link } : {}), ...(flag ? { flag } : {}) });
    const live = (tm?.watch_top ?? []).map((b) => ({ b, est: estimate(b.product, b.price, b.title), sold: (b.product ? priceOf.get(b.product)?.sold : null) ?? 0 }));
    // a tap on a car: 到期不再上 / 恢复, or 现在下架 (an approval, Trade Me's fee) — brain rows' act; dt does it (owner
    // 2026-12-17: 是不是在这里可以点击下次下架，这个车以后就不再上了)
    // and (owner 2026-12-22: 成本区间直接在这里可以帮人选择，利润推演和改价也可以在这里): 💰 进货价 for a car without one, as
    // ¥50 ranges up to the most it may cost without losing money (at the 预估毛利's fee and freight, today's rate);
    // 🧮 利润预演 (dt's sum, in the room); 🏷 改价 ± a few dollars (dt sends an approval card). Every car has them, in
    // the catalogue or not (owner 2026-12-22: 这儿还是没改啊, on a car that isn't); dt takes the listing's own title and price
    const cnyRanges = (b: (typeof live)[number]["b"]) => {
      const price = b.price ?? (b.product ? priceOf.get(b.product)?.our_price : null);
      if (price == null || !rate) return [];
      const top = Math.floor((price * (1 - feePct) - freightFor(b.title)) / rate / 50) * 50;
      return Array.from({ length: 6 }, (_, i) => top - 300 + i * 50).filter((lo) => lo >= 50)
        .map((lo) => ({ value: `${lo}-${lo + 50}`, label: `¥${lo}–${lo + 50}` }));
    };
    const carAct = (b: (typeof live)[number]["b"]): Act | undefined => {
      if (!b.listing_id) return undefined;
      const ranges = goodsCost(b.product, b.title) == null ? cnyRanges(b) : [];
      return { ref: String(b.listing_id), buttons: [
        ...(ranges.length >= 2 ? [{ key: "cost", label: "💰 进货价", options: ranges }] : []),
        { key: "profit", label: "🧮 利润预演" },
        { key: "reprice", label: "🏷 改价", options: [-20, -10, 10, 20].map((d) => ({ value: String(d), label: `${d < 0 ? "−" : "+"}$${Math.abs(d)}` })) },
        b.no_relist ? { key: "relist_ok", label: "↩️ 恢复自动上" } : { key: "no_relist", label: "🚫 到期不再上" },
        // owner 12-29: 下架要选原因 — didn't sell → the site keeps it; no stock → off the site too
        { key: "withdraw_slow", label: "📉 下架·卖得不好", confirm: "从 Trade Me 撤下（可能有下架费），网站继续卖。会发审批卡，确定？" },
        { key: "withdraw_nostock", label: "📦 下架·没货了", confirm: "从 Trade Me 撤下（可能有下架费），网站也下。会发审批卡，确定？" }] };
    };
    // a tap on a car also shows how it does (owner 2027-01-02: 在售的时候就可以看 Trade Me 的关注，也可以看他帖子里面的播放量):
    // plays, looks, watchers and sales as bars against the best live car, a sentence on what to do, and each video
    type Car = (typeof live)[number];
    const videoPlays = (v: NonNullable<Car["b"]["videos"]>[number]) => {
      const got = Object.values(v.views).filter((n): n is number => n != null);
      return got.length ? got.reduce((a, n) => a + n, 0) : null;
    };
    const playsOf = (b: Car["b"]) => (b.videos ?? []).reduce((a, v) => a + (videoPlays(v) ?? 0), 0);
    const best = (f: (c: Car) => number) => Math.max(1, ...live.map(f));
    const top = { plays: best((c) => playsOf(c.b)), views: best((c) => c.b.views), watchers: best((c) => c.b.watchers), sold: best((c) => c.sold) };
    const usual = tm?.video_usual ?? null;
    // small numbers: a video wins at 5× the usual, a car is wanted at 3 watchers, nothing is given up before 3 videos
    const carNote = (b: Car["b"]) => {
      const vs = (b.videos ?? []).map(videoPlays).filter((n): n is number => n != null);
      const won = !!usual && vs.some((n) => n >= 5 * usual), wanted = b.watchers >= 3;
      // Trade Me counts a relisted car from 0 again: few looks yet says nothing about the car
      if (won) return wanted ? "🔥 视频有人看，车也有人要：多推" : b.views < 10 ? "🎬 视频有人看；Trade Me 浏览还少，先等等" : "🎬 视频有人看，关注的人少：看看价格";
      if (!b.videos?.length) return wanted ? "👀 有人关注，还没发过视频：可以做一条" : "⏳ 还没发过视频，看不出来";
      if (wanted) return vs.length ? "🔧 有人关注，视频播放一般：换个开头再发" : "⏳ 有人关注，视频的播放数还没读到";
      return vs.length >= 3 && b.views >= 10 ? `💤 发了 ${vs.length} 条播放和关注都少：先别推` : `⏳ 还看不出来（才发 ${b.videos.length} 条视频）`;
    };
    const carMore = ({ b, sold }: Car): More => {
      const vs = b.videos ?? [], most = Math.max(0, ...vs.map((v) => videoPlays(v) ?? 0));
      const times = usual && most ? most / usual : null;
      return {
        note: carNote(b),
        bars: [
          { label: "▶️ 视频播放", value: playsOf(b), of: top.plays, ...(times ? { text: `最好一条是平时 ${times >= 10 ? Math.round(times) : times.toFixed(1)} 倍` } : {}) },
          { label: "👀 Trade Me 浏览", value: b.views, of: top.views },
          { label: "♥ Trade Me 关注", value: b.watchers, of: top.watchers },
          { label: "💰 卖过", value: sold, of: top.sold, text: "台" }],
        items: vs.map((v) => {
          const n = videoPlays(v), each = (name: string, x?: number | null) => (x === undefined ? null : `${name} ${x ?? "没读到"}`);
          return { label: `🎬 ${Number(v.day.slice(5, 7))}月${Number(v.day.slice(8, 10))}日的视频`, value: n == null ? "没读到" : `${n} 次`,
            sub: cut([each("Facebook", v.views.facebook), each("Instagram", v.views.instagram)].filter(Boolean).join(" · "), 60),
            ...(v.image?.startsWith("https://") && v.image.length <= 300 ? { image: v.image } : {}), ...(v.watch ? { link: v.watch } : {}) };
        }),
      };
    };
    const carRow = ({ b, est, sold }: (typeof live)[number]) => ({ ...brainRow(carName(b),
      `♥${b.watchers} · ${est == null ? "成本缺" : `毛利≈${money0(est)}`}`, b.photo,
      [b.no_relist ? "🚫 到期不再上" : null, b.rank ? `排名 #${b.rank}` : "搜不到", sold ? `卖过 ${sold} 台` : null, `浏览 ${b.views}`, b.price != null ? `售价 ${money0(b.price)}` : null]
        .filter(Boolean).join(" · "), undefined, est != null && est < 30), ...(carAct(b) ? { act: carAct(b) } : {}) });
    const sorts: [string, (a: (typeof live)[number], b: (typeof live)[number]) => number][] = [
      ["按关注", (x, y) => y.b.watchers - x.b.watchers || y.b.views - x.b.views],
      ["按搜索排名", (x, y) => (x.b.rank ?? 9999) - (y.b.rank ?? 9999) || y.b.watchers - x.b.watchers],
      ["按播放量", (x, y) => playsOf(y.b) - playsOf(x.b) || y.b.watchers - x.b.watchers],
      ["按历史销量", (x, y) => y.sold - x.sold || y.b.watchers - x.b.watchers],
    ];
    const missingRows = noCost.slice(0, 30).map((p) => brainRow(p.name, "填进货价", p.image, "点开去商品与价格，可以填一个区间",
      `${request.nextUrl.origin}/catalog?missing=1&q=${encodeURIComponent(p.name)}`, true));
    const kpis = blocks.flatMap((b) => b.kpis).flatMap(([label, v]) => {
      const m = v.match(/^\$?(−|-)?([\d,.]+)\s*(.*)$/);
      return m ? [{ label: cut(label, 30), value: Number(m[2].replace(/,/g, "")) * (m[1] ? -1 : 1), unit: cut(m[3] || (v.startsWith("$") ? "$" : ""), 10) || undefined, good: "none",
        ...(part === "cars" && label === "还缺" ? { detail: { rows: missingRows.length ? missingRows : [brainRow("全部都有进货价了")], note: "点一台去填，可以填区间" } } : {}) }] : [];
    }).slice(0, 8);
    const lists = part === "cars"
      // one list, the orders as chips the reader taps (brain lists.views; owner 2026-12-16: 按关注 按销量排…我自己点)
      ? [(() => {
          const note = cut(`毛利≈ 售价 − Trade Me 费 ${Math.round(feePct * 100)}% − 进货 − 空运 $65（1:12 $100）${live.length > 100 ? "；列前 100 台" : ""}`, 80);
          const [first, ...rest] = sorts.map(([name, by]) => ({ name: cut(name, 12), note, rows: [...live].sort(by).slice(0, 100)
            .map((c) => (name === "按播放量" ? { ...carRow(c), value: `▶️ ${playsOf(c.b)}` } : carRow(c))) }));   // every car (brain lists ≤ 100; owner 2026-12-17: 显示全部的车)
          return { label: cut(`在售 ${live.length} 台`, 30), ...first,
            // `more` once, on the first order's rows (brain finds it for the others by act.ref)
            rows: first.rows.map((r, i) => ({ ...r, more: carMore([...live].sort(sorts[0][1])[i]) })), views: rest };
        })()]
      : blocks.map((b) => ({
          label: cut(b.title, 30),
          ...(b.note || (!b.lines.length && b.empty) ? { note: cut(b.lines.length ? b.note : b.empty, 80) } : {}),
          rows: b.lines.slice(0, 30).map(([l, r, ph, sub]) => brainRow(l, r, ph, sub)),
        }));
    return NextResponse.json({
      title, text: verdict,
      metrics: kpis,
      lists,
      link: `${request.nextUrl.origin}/${part === "cars" ? "ops" : "books"}`,
    });
  }
  for (const b of blocks) b.lines = b.lines.map(wrap);
  const photos = new Map<string, string | null>();
  const wanted = Array.from(new Set(blocks.flatMap((b) => b.lines.map((l) => l[2]).filter((u): u is string => !!u))));
  await Promise.all(wanted.map(async (u) => photos.set(u, await inline(u))));
  for (const b of blocks) b.lines = b.lines.map(([l, r, p, sub]) => wrap([l, r, p ? photos.get(p) ?? null : null, sub]));
  const blockH = (b: Block) => 56 + (b.kpis.length ? 112 : 0) + (b.lines.length ? b.lines.reduce((h, l) => h + rowH(l), 0) : b.empty ? ROW1 : 0)
    + (b.note ? 34 : 0) + 36;
  const height = () => PAD + 100 + 90 + blocks.reduce((h, b) => h + blockH(b) + 20, 0) + 80 + PAD;
  // over the WeChat limit: drop rows from the longest block first (details stay on the pages)
  while (height() > MAX_H) {
    const b = blocks.reduce((x, y) => (y.lines.length > x.lines.length ? y : x));
    if (b.lines.length <= 3) break;
    b.lines = b.lines.slice(0, -1);
    b.cut = (b.cut ?? 0) + 1;
    b.note = `还有 ${b.cut} 件放不下，在账本「运营」页看全。`;
  }
  const H = height();

  const sub = `截至 ${nzTime(now.toISOString())}` + (s.built ? ` · 广告/Trade Me 数据 ${nzTime(s.built)}` : "");
  const footer = part === "cars"
    ? "数字和账本网页一样，看「运营」。照片是 Trade Me 刊登的第一张。比价、该进什么车、新上架怎么样、没人关注：各问各的。"
    : "这张只看利润。其他的各问各的：账本、广告、库存、排名、分账、在售。全部指令：说「指令」。";
  const allText = [title, sub, verdict, footer,
    ...blocks.flatMap((b) => [b.title, b.empty ?? "", b.note ?? "", ...b.kpis.flatMap((k) => [k[0], k[1]]), ...b.lines.flatMap((l) => [l[0], l[1] ?? "", l[3] ?? ""])]),
    "0123456789$.,%−—·（）/：…「」、+ "].join("");
  const [regular, bold] = await Promise.all([font(allText, 400), font(allText, 700)]);
  const box = { display: "flex", flexDirection: "column" as const, background: C.card, borderRadius: 16, padding: "18px 24px" };

  return new ImageResponse(
    (
      <div style={{ width: W, height: H, display: "flex", flexDirection: "column", background: C.bg, padding: PAD, fontFamily: "NotoSC", color: C.text }}>
        <div style={{ display: "flex", flexDirection: "column", height: 100 }}>
          <div style={{ fontSize: 46, fontWeight: 700 }}>{title}</div>
          <div style={{ fontSize: 20, color: C.muted, marginTop: 6 }}>{sub}</div>
        </div>
        <div style={{ ...box, height: 90, justifyContent: "center", fontSize: part === "cars" ? 28 : 44, fontWeight: 700, color: verdictColor }}>{verdict}</div>
        {blocks.map((b) => (
          <div key={b.title} style={{ ...box, marginTop: 20 }}>
            <div style={{ fontSize: 28, fontWeight: 700, height: 44 }}>{b.title}</div>
            {b.kpis.length > 0 && (
              <div style={{ display: "flex", gap: 12, height: 100, marginBottom: 12 }}>
                {b.kpis.map(([label, value, color]) => (
                  <div key={label} style={{ flex: 1, display: "flex", flexDirection: "column", justifyContent: "center", background: C.bg, borderRadius: 12, padding: "0 16px" }}>
                    <div style={{ fontSize: 17, color: C.muted }}>{label}</div>
                    <div style={{ fontSize: 32, fontWeight: 700, color: color ?? C.text, marginTop: 4 }}>{value}</div>
                  </div>
                ))}
              </div>
            )}
            {b.lines.map(([l, r, p, sub], i) => (
              <div key={i} style={{ display: "flex", height: rowH([l, r, p, sub]), alignItems: "center", fontSize: FS, lineHeight: `${ROW_EXTRA}px`, borderTop: `1px solid ${C.line}` }}>
                {p ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={p} width={PHOTO_W} height={PHOTO_H} style={{ objectFit: "cover", borderRadius: 8, marginRight: 14 }} alt="" />
                ) : null}
                {sub ? (
                  <div style={{ flex: 1, display: "flex", flexDirection: "column" }}>
                    <div style={{ display: "flex" }}>{l}</div>
                    <div style={{ display: "flex", fontSize: 19, color: sub.startsWith("成本缺") ? C.amber : C.green, marginTop: 2 }}>{sub}</div>
                  </div>
                ) : <div style={{ flex: 1, display: "flex" }}>{l}</div>}
                {r ? <div style={{ color: C.muted, marginLeft: 16, whiteSpace: "nowrap" }}>{r}</div> : null}
              </div>
            ))}
            {!b.lines.length && b.empty ? <div style={{ fontSize: 20, color: C.muted, height: ROW1, display: "flex", alignItems: "center" }}>{b.empty}</div> : null}
            {b.note ? <div style={{ fontSize: 18, color: C.muted, height: 34, display: "flex", alignItems: "flex-end" }}>{b.note}</div> : null}
          </div>
        ))}
        <div style={{ fontSize: 18, color: C.muted, marginTop: 20, lineHeight: 1.5 }}>{footer}</div>
      </div>
    ),
    { width: W, height: H, fonts: [{ name: "NotoSC", data: regular, weight: 400 }, { name: "NotoSC", data: bold, weight: 700 }] },
  );
}
