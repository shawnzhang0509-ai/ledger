import { NextRequest, NextResponse } from "next/server";
import { unstable_noStore as noStore } from "next/cache";
import { catalogData } from "@/lib/db";
import { getKvClient } from "@/lib/kv";
import { pushTokenMatches } from "@/lib/session";
import { cleanEmail } from "@/lib/subscribe";
import { BANK, SHIPPING_ZONES, SITE_OFF_KEY, clip, loadSiteOff, loadSiteOrders, newRef, saveSiteOrders, sitePrice, type SiteOrder } from "@/lib/site-orders";

// POST from www.driftae.com: a visitor orders one car. The price is worked out here (the live Trade Me price less
// SITE_DISCOUNT; a car down on Trade Me keeps selling here unless it is off the site), never taken from the page. The answer carries the bank details and reference; the server mails the same
// (dt site mail, every 2 min) and tells the team. GET / POST with the server's Bearer token: the list, and
// mailed / paid / cancel (lib/site-orders.ts).
export const dynamic = "force-dynamic";

const ORIGINS = new Set(["https://www.driftae.com", "https://driftae.com", "http://localhost:4173", "http://localhost:5173"]);

function cors(request: NextRequest): Record<string, string> {
  const origin = request.headers.get("origin") ?? "";
  return ORIGINS.has(origin)
    ? { "Access-Control-Allow-Origin": origin, "Access-Control-Allow-Methods": "POST", "Access-Control-Allow-Headers": "Content-Type", Vary: "Origin" }
    : { Vary: "Origin" };
}

export function OPTIONS(request: NextRequest) {
  return new NextResponse(null, { status: 204, headers: cors(request) });
}

async function tooMany(request: NextRequest) {
  const ip = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
  try {
    const kv = getKvClient(), key = `site-order:ip:${ip}`;
    const n = await kv.incr(key);
    if (n === 1) await kv.expire(key, 3600);
    return n > 8;
  } catch {
    return false;
  }
}

export async function POST(request: NextRequest) {
  noStore();
  if (pushTokenMatches(request.headers.get("authorization"))) return serverAction(request);
  const headers = cors(request);
  if (!headers["Access-Control-Allow-Origin"]) return NextResponse.json({ error: "Forbidden" }, { status: 403, headers });
  const body = await request.json().catch(() => ({}));
  if (body.website) return NextResponse.json({ ok: true }, { headers });          // honeypot
  const email = cleanEmail(body.email);
  const name = clip(body.name, 80), phone = clip(body.phone, 30), address = clip(body.address, 300), note = clip(body.note, 300);
  const productId = clip(body.productId, 120), zone = clip(body.zone, 20);
  if (!email || !name || !address || !productId || !SHIPPING_ZONES[zone]) {
    return NextResponse.json({ error: "Please fill in your name, email, address and delivery area" }, { status: 400, headers });
  }
  if (await tooMany(request)) return NextResponse.json({ error: "Too many orders, please try later" }, { status: 429, headers });
  let tm = 0, model = "";
  try {
    const [{ prices, status }, off] = await Promise.all([catalogData(), loadSiteOff()]);
    const st = status.find((s) => s.product_id === productId);
    const pr = prices.find((p) => p.product_id === productId && p.price != null);
    tm = Number(pr?.price ?? st?.tm_price ?? 0);
    model = clip(pr?.title || st?.title || productId, 120);
    if (!tm || off[productId]) return NextResponse.json({ error: "Sorry, this model isn't available right now" }, { status: 409, headers });
  } catch {
    return NextResponse.json({ error: "Please try again later" }, { status: 503, headers });
  }
  const price = sitePrice(tm), shipping = SHIPPING_ZONES[zone].price;
  const order: SiteOrder = { ref: newRef(), productId, model, price, tmPrice: tm, zone, shipping,
    total: Math.round((price + shipping) * 100) / 100, name, email, phone, address, note, status: "awaiting",
    createdAt: new Date().toISOString() };
  try {
    const orders = await loadSiteOrders();
    while (orders.some((o) => o.ref === order.ref)) order.ref = newRef();
    orders.push(order);
    await saveSiteOrders(orders);
  } catch {
    return NextResponse.json({ error: "Please try again later" }, { status: 503, headers });
  }
  return NextResponse.json({ ok: true, ref: order.ref, model, price, shipping, total: order.total, bank: BANK }, { headers });
}

export async function GET(request: NextRequest) {
  noStore();
  if (!pushTokenMatches(request.headers.get("authorization"))) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const orders = await loadSiteOrders();
  const q = request.nextUrl.searchParams;
  if (q.get("off")) return NextResponse.json({ off: await loadSiteOff() });
  const list = q.get("outbox") ? orders.filter((o) => o.status === "awaiting" && !o.mailedAt)
    : q.get("all") ? orders : orders.filter((o) => o.status === "awaiting");
  return NextResponse.json({ orders: list, bank: BANK });
}

/** The server: mailed (refs), paid (ref, by) → the sale for the books, cancel (ref, by); off / on (productId, why, by). */
async function serverAction(request: NextRequest) {
  const body = await request.json().catch(() => ({}));
  if (body.action === "off" || body.action === "on") {
    const id = clip(body.productId, 120);
    if (!id) return NextResponse.json({ error: "Need productId" }, { status: 400 });
    const off = await loadSiteOff(), was = Boolean(off[id]);
    if (body.action === "off") off[id] = { why: clip(body.why, 200) || "no_stock", at: new Date().toISOString(), by: clip(body.by, 40) };
    else delete off[id];
    await getKvClient().set(SITE_OFF_KEY, off);
    return NextResponse.json({ ok: true, productId: id, off: body.action === "off", changed: was !== (body.action === "off") });
  }
  const orders = await loadSiteOrders(), now = new Date().toISOString();
  if (body.action === "mailed") {
    const refs = new Set(Array.isArray(body.refs) ? body.refs.map(String) : []);
    for (const o of orders) if (refs.has(o.ref) && !o.mailedAt) o.mailedAt = now;
    await saveSiteOrders(orders);
    return NextResponse.json({ ok: true });
  }
  const o = orders.find((x) => x.ref === clip(body.ref, 12).toUpperCase());
  if (!o) return NextResponse.json({ error: "No such order" }, { status: 404 });
  if (body.action === "paid" || body.action === "cancel") {
    if (o.status !== "awaiting") return NextResponse.json({ error: `Already ${o.status}`, order: o }, { status: 409 });
    if (body.action === "paid") { o.status = "paid"; o.paidAt = now; } else { o.status = "cancelled"; o.cancelledAt = now; }
    o.by = clip(body.by, 40);
    await saveSiteOrders(orders);
    return NextResponse.json({ ok: true, order: o });
  }
  return NextResponse.json({ error: "Need action mailed|paid|cancel" }, { status: 400 });
}
