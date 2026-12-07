import { NextRequest, NextResponse } from "next/server";
import { loadStatementsCard } from "@/lib/statements-server";
import { isAuthenticated, pushTokenMatches, viewLink } from "@/lib/session";

// The 报表's eight numbers with what is behind each: /report's tiles, and for the bots the same as a brain report card
// (`dt orders statements --brain`), whose 看全文 opens /report without a password (team only, like brain's 看全部).
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const bot = pushTokenMatches(request.headers.get("authorization"));
  if (!bot && !isAuthenticated(request)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const card = await loadStatementsCard();
  if (!card) return NextResponse.json({ error: "Rates or 分账 records unavailable" }, { status: 503 });
  return NextResponse.json(bot ? { ...card, link: viewLink(request.nextUrl.origin, "admin", "/report") ?? undefined } : card);
}
