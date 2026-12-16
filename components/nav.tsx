"use client";

import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";

// One bar on every page, the same everywhere (owner 2026-12-11: 找个商品与价格去这么拐弯抹角的地方): any page is one tap
// from any other. Grouped money · goods · orders · running; each page has one name, the one on its title.
export const PAGES: [string, string][][] = [
  // 报表 first, 账本 is 流水账 (owner 2026-12-16: 这个是不是其实是流水账…报表放前面一些)
  [["/report", "报表"], ["/", "总览"]],
  [["/books", "流水账"], ["/split", "分账"]],
  [["/new", "上新"], ["/catalog", "商品与价格"], ["/stock", "库存"], ["/market", "比价"]],
  [["/orders", "订单"], ["/photos", "上传照片"]],
  [["/ops", "运营"], ["/team", "bot"]],
];

// Pages for people outside the team, or on the way in: no bar.
const BARE = [/^\/brain/, /^\/unsubscribe/, /^\/v\//];

export function Nav() {
  const path = usePathname() ?? "/";
  const bar = useRef<HTMLDivElement>(null);
  // a phone shows half the bar (owner 12-14: 都不知道往后拖): the page you're on is scrolled into view, and a fade
  // with › / ‹ on the edge says there is more that way
  const [more, setMore] = useState({ left: false, right: false });
  useEffect(() => {
    const el = bar.current;
    if (!el) return;
    const check = () => setMore({ left: el.scrollLeft > 4, right: el.scrollLeft + el.clientWidth < el.scrollWidth - 4 });
    el.querySelector<HTMLElement>("[aria-current=page]")?.scrollIntoView({ inline: "center", block: "nearest" });
    check();
    el.addEventListener("scroll", check, { passive: true });
    window.addEventListener("resize", check);
    return () => { el.removeEventListener("scroll", check); window.removeEventListener("resize", check); };
  }, [path]);
  if (BARE.some((r) => r.test(path))) return null;
  const here = (href: string) => (href === "/" ? path === "/" : path.startsWith(href));
  const edge = "pointer-events-none absolute inset-y-0 flex w-12 items-center text-xl font-bold text-slate-500";
  return (
    <nav aria-label="页面" className="sticky top-0 z-30 bg-slate-50/95 backdrop-blur border-b border-slate-200">
      <div className="relative max-w-7xl mx-auto">
        <div ref={bar} className="flex items-center gap-1.5 overflow-x-auto px-4 py-2 [scrollbar-width:none]">
          {PAGES.map((group, i) => (
            <div key={i} className="flex shrink-0 items-center gap-1.5">
              {i > 0 && <span className="mx-1 h-5 w-px bg-slate-300" aria-hidden />}
              {group.map(([href, name]) => (
                <a key={href} href={href} aria-current={here(href) ? "page" : undefined}
                  className={`flex h-9 items-center rounded-full px-3.5 text-sm font-semibold whitespace-nowrap active:opacity-70 ${
                    here(href) ? "bg-slate-900 text-white" : "bg-white text-slate-700 hover:bg-slate-100"}`}>
                  {name}
                </a>
              ))}
            </div>
          ))}
        </div>
        {more.left && <span aria-hidden className={`${edge} left-0 justify-start pl-1 bg-gradient-to-r from-slate-50 via-slate-50/90 to-transparent`}>‹</span>}
        {more.right && <span aria-hidden className={`${edge} right-0 justify-end pr-1 bg-gradient-to-l from-slate-50 via-slate-50/90 to-transparent`}>›</span>}
      </div>
    </nav>
  );
}
