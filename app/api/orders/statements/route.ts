import { NextRequest, NextResponse } from "next/server";
import { loadStatements } from "@/lib/statements-server";
import { isAuthenticated, pushTokenMatches } from "@/lib/session";

// 报表 in yuan: 利润表 by month and 资产负债表 today. For the /report page, the bots (`dt orders statements`) and brain.
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  if (!isAuthenticated(request) && !pushTokenMatches(request.headers.get("authorization"))) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const s = await loadStatements();
  return s ? NextResponse.json(s) : NextResponse.json({ error: "Rates or 分账 records unavailable" }, { status: 503 });
}
