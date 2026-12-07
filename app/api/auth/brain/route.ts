import { NextRequest, NextResponse } from "next/server";
import { PEOPLE } from "@/lib/split";
import { SESSION_COOKIE, SESSION_MAX_AGE, brainTicket, createSessionToken } from "@/lib/session";

// Signed in from brain's 账本 tab (lib/session.ts brainTicket): the ticket names the person, the cookie keeps them for
// 30 days, and what they record says who (分账 `by`).
export async function POST(request: NextRequest) {
  const b = await request.json().catch(() => null);
  const t = brainTicket(b?.t);
  if (!t) return NextResponse.json({ error: "这个入口过期了，回 Brain 再点一次「账本」" }, { status: 401 });
  const token = createSessionToken("admin", undefined, t.person);
  if (!token) return NextResponse.json({ error: "Server not configured" }, { status: 500 });
  const response = NextResponse.json({ ok: true, who: t.person, name: PEOPLE[t.person] });
  response.cookies.set(SESSION_COOKIE, token, {
    httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", maxAge: SESSION_MAX_AGE, path: "/",
  });
  return response;
}
