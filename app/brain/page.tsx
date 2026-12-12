"use client";

import { useEffect, useState } from "react";

// From brain's 账本 tab: the ticket after # (never sent in an address, so never in a log) → signed in as that person →
// the page tapped there (`to`, one of this site's own pages, maybe with #row; 报表 when none).
export default function FromBrain() {
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    const h = new URLSearchParams(window.location.hash.slice(1));
    const t = h.get("t"), to = h.get("to") ?? "";
    const next = /^\/[a-z][\w\-/]*([?#][\w\-=&.%]*)?$/.test(to) ? to : "/report";   // this site only: /stock#D-0012
    history.replaceState(null, "", "/brain");   // the ticket leaves the address bar at once
    if (!t) return setError("没有带登录信息，回 Brain 再点一次「账本」");
    fetch("/api/auth/brain", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ t }) })
      .then(async (r) => (r.ok ? window.location.replace(next) : setError((await r.json()).error ?? "没进去")))
      .catch(() => setError("连不上账本"));
  }, []);
  return <div className="min-h-screen flex items-center justify-center bg-slate-50 text-slate-600 p-8 text-center">{error ?? "正在用 Brain 的账号进账本…"}</div>;
}
