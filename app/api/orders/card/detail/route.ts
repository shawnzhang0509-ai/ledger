import { NextRequest, NextResponse } from "next/server";
import { getKvClient } from "@/lib/kv";
import { loadBooks } from "@/lib/books-server";
import { booksCard } from "@/lib/books-detail";
import { isAuthenticated, pushTokenMatches, viewLink } from "@/lib/session";

// The 账本 picture's numbers with the sales behind each, for the bots' brain card (`dt orders card` leaves it beside
// the picture; brain's adapter posts the card with the picture on top). Same photos as the picture (ops:metrics).
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const bot = pushTokenMatches(request.headers.get("authorization"));
  if (!bot && !isAuthenticated(request)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const [b, snap] = await Promise.all([loadBooks(), getKvClient().get("ops:metrics").catch(() => null)]);
  const photos = ((snap ?? {}) as { order_photos?: Record<string, string | null> }).order_photos ?? {};
  const card = booksCard(b, (l) => photos[l.orderId] ?? null, (l) => `${request.nextUrl.origin}/orders?q=${encodeURIComponent(l.orderId)}`);
  return NextResponse.json(bot ? { ...card, link: viewLink(request.nextUrl.origin, "admin", "/books") ?? undefined } : card);
}
