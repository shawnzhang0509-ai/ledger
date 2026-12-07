import { NextRequest, NextResponse } from "next/server";
import { addSplitEntry, voidSplitEntry } from "@/lib/split-db";
import { loadSplitReport } from "@/lib/split-server";
import { CATEGORIES, KINDS, Kind, PEOPLE, Person } from "@/lib/split";
import { nzdPerCny, usdPerNzdOn } from "@/lib/market-server";
import { nzDate } from "@/lib/stock";
import { pushTokenMatches, sessionRole, sessionWho } from "@/lib/session";

// 分账: the report (GET) and its records (POST), from the bots (`dt split …`, `by` = who asked) and the /split page.
export const dynamic = "force-dynamic";

const s = (v: unknown, n = 200) => (typeof v === "string" && v.trim() ? v.trim().slice(0, n) : null);
const bad = (error: string, status = 400) => NextResponse.json({ error }, { status });
const isPerson = (v: unknown): v is Person => typeof v === "string" && v in PEOPLE;

export async function GET(request: NextRequest) {
  if (!sessionRole(request) && !pushTokenMatches(request.headers.get("authorization"))) return bad("Unauthorized", 401);
  return NextResponse.json(await loadSplitReport());
}

export async function POST(request: NextRequest) {
  const server = pushTokenMatches(request.headers.get("authorization"));
  const role = server ? null : sessionRole(request);
  if (!server && !role) return bad("Unauthorized", 401);
  const b = await request.json().catch(() => null);
  if (!b || typeof b !== "object") return bad("Bad body");
  const by = server ? `bot:${(s(b.by, 40) ?? "server").replace(/[^\w一-鿿-]/g, "")}` : `page:${sessionWho(request) ?? role}`;

  if (b.action === "void") {
    const ok = await voidSplitEntry(String(b.id ?? ""), `${by} ${nzDate(new Date())} ${s(b.why, 120) ?? ""}`.trim());
    return ok ? NextResponse.json({ success: true }) : bad("No such entry, or already voided", 404);
  }
  if (b.action !== "add") return bad("action add|void");

  const kind = b.kind as Kind;
  if (!isPerson(b.who) || !(kind in KINDS)) return bad("Need who shawn|wife|stella and kind capital|advance|transfer|exchange");
  if (kind === "transfer" && (!isPerson(b.to) || b.to === b.who)) return bad("A transfer needs `to`, another person");
  const day = s(b.day, 10) ?? nzDate(new Date());
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return bad("day is YYYY-MM-DD");

  const category = s(b.category, 20);
  if (category && !CATEGORIES.includes(category)) return bad(`category one of ${CATEGORIES.join(" ")}`);
  // a bill in US dollars (AI, servers): turned into NZD at that day's rate, the dollars kept in 说明
  let what = s(b.what, 200);
  if (b.usd != null && b.usd !== "") {
    const usd = Number(b.usd), perNzd = await usdPerNzdOn(day);
    if (!Number.isFinite(usd) || usd <= 0) return bad("usd must be positive");
    if (!perNzd) return bad("No USD rate for that day: give nzd");
    b.nzd = usd / perNzd;
    what = `${what ? what + " · " : ""}US$${usd.toFixed(2)} @ ${perNzd}`.slice(0, 200);
  }
  const cny = b.cny == null || b.cny === "" ? null : Number(b.cny);
  let nzd = b.nzd == null || b.nzd === "" ? null : Number(b.nzd);
  let rate = b.rate == null || b.rate === "" ? null : Number(b.rate);   // CNY per NZD
  if (cny != null && nzd == null && kind !== "exchange") {
    if (rate == null) {
      const today = await nzdPerCny();
      rate = today ? Math.round((1 / today) * 10000) / 10000 : null;
    }
    if (!rate || rate <= 0) return bad("No exchange rate today: give nzd or rate");
    nzd = cny / rate;
  }
  if (kind === "exchange") {   // what really happened: both sides as the bank or Wise showed them
    if (nzd == null || cny == null || !(nzd > 0) || !(cny > 0) || !Number.isFinite(nzd + cny)) return bad("换汇 needs both nzd (out) and cny (in)");
    rate = Math.round((cny / nzd) * 10000) / 10000;
  }
  if (nzd == null || !Number.isFinite(nzd) || nzd <= 0 || (cny != null && (!Number.isFinite(cny) || cny <= 0))) return bad("Need a positive nzd or cny");

  const id = crypto.randomUUID().slice(0, 8);
  await addSplitEntry({ id, day, who: b.who, kind, to: kind === "transfer" ? b.to : null, category: kind === "exchange" ? null : category,
    nzd: Math.round(nzd * 100) / 100, cny, rate, what, order_id: s(b.order_id, 40), by });
  return NextResponse.json({ success: true, id, nzd: Math.round(nzd * 100) / 100, rate });
}
