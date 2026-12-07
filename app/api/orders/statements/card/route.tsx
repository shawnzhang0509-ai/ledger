import { NextRequest, NextResponse } from "next/server";
import { loadStatements } from "@/lib/statements-server";
import { statementsCard } from "@/lib/statements-card";
import { isAuthenticated, pushTokenMatches } from "@/lib/session";

// 报表 as a picture for the bots (`dt orders statements --card`); lib/statements-card.tsx draws it.
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  if (!isAuthenticated(request) && !pushTokenMatches(request.headers.get("authorization"))) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const s = await loadStatements();
  return s ? statementsCard(s) : NextResponse.json({ error: "Rates or 分账 records unavailable" }, { status: 503 });
}
