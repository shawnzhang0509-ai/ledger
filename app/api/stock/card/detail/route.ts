import { NextRequest, NextResponse } from "next/server";
import { loadStockReport } from "@/lib/books-server";
import { stockCard } from "@/lib/stock-detail";
import { isAuthenticated, pushTokenMatches } from "@/lib/session";

// The 库存 picture's numbers and cars for the bots' brain card (`dt stock card` leaves it beside the picture; brain's
// adapter posts the card instead). Each car links to its row on /stock, which brain opens signed in as the person.
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  if (!pushTokenMatches(request.headers.get("authorization")) && !isAuthenticated(request)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  return NextResponse.json(stockCard(await loadStockReport(), request.nextUrl.origin));
}
