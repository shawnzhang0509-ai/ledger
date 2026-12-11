"use client";

import { usePathname } from "next/navigation";

// One bar on every page, the same everywhere (owner 2026-12-11: 找个商品与价格去这么拐弯抹角的地方): any page is one tap
// from any other. Grouped money · goods · orders · running; each page has one name, the one on its title.
export const PAGES: [string, string][][] = [
  [["/", "总览"]],
  [["/report", "报表"], ["/books", "账本"], ["/split", "分账"]],
  [["/catalog", "商品与价格"], ["/stock", "库存"], ["/market", "比价"]],
  [["/orders", "订单"], ["/photos", "上传照片"]],
  [["/ops", "运营"], ["/team", "bot"]],
];

// Pages for people outside the team, or on the way in: no bar.
const BARE = [/^\/brain/, /^\/unsubscribe/, /^\/v\//];

export function Nav() {
  const path = usePathname() ?? "/";
  if (BARE.some((r) => r.test(path))) return null;
  const here = (href: string) => (href === "/" ? path === "/" : path.startsWith(href));
  return (
    <nav aria-label="页面" className="sticky top-0 z-30 bg-slate-50/95 backdrop-blur border-b border-slate-200">
      <div className="max-w-7xl mx-auto flex items-center gap-1.5 overflow-x-auto px-4 py-2 [scrollbar-width:none]">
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
    </nav>
  );
}
