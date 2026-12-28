import { randomBytes } from "crypto";
import { getKvClient } from "@/lib/kv";

// Orders placed on www.driftae.com (owner 2026-12-28: 公司账号开好了…网站比 Trade Me 便宜 6 块钱, because there is no
// success fee). Paid by bank transfer into Proton Tech Limited's account, the reference being the order number. An order
// waits here until someone sees the money and tells a bot (dt site paid W-…); only then does it become a sale in the books
// (/api/orders/bot add), so an unpaid order never shows in 报表. No GST yet (owner 12-28: 暂时还没注册gst).

export const SITE_DISCOUNT = 6;                     // NZ$ under the Trade Me price
export const BANK = { name: "Proton Tech Limited", account: "06-0301-0680791-00" } as const;
export const SITE_ORDERS_KEY = "diecast:site-orders";
// Off the site (owner 2026-12-29: Trade Me 下架 because it didn't sell → the site keeps it; because we can't get it
// any more → off the site too). {product id: why, when, who}; dt site off / on, and dt trademe withdraw --why no_stock.
export const SITE_OFF_KEY = "diecast:site-off";
export type SiteOff = Record<string, { why: string; at: string; by: string }>;

export async function loadSiteOff(): Promise<SiteOff> {
  return ((await getKvClient().get<SiteOff>(SITE_OFF_KEY)) || {});
}

/** Courier rates, the same as on our Trade Me listings and the site (diecast src/config/shipping.ts): change together. */
export const SHIPPING_ZONES: Record<string, { label: string; price: number }> = {
  "akl-urban": { label: "Auckland — urban", price: 6.84 },
  "akl-rural": { label: "Auckland — rural", price: 12.73 },
  "ni-urban": { label: "North Island — urban", price: 8.79 },
  "ni-rural": { label: "North Island — rural", price: 14.68 },
  "si-urban": { label: "South Island — urban", price: 12.54 },
  "si-rural": { label: "South Island — rural", price: 18.43 },
};

export type SiteOrderStatus = "awaiting" | "paid" | "cancelled";
export interface SiteOrder {
  ref: string;                 // W-123456: the bank reference and the books' orderId
  productId: string; model: string;
  price: number; tmPrice: number; zone: string; shipping: number; total: number;
  name: string; email: string; phone: string; address: string; note: string;
  status: SiteOrderStatus;
  createdAt: string; mailedAt?: string; paidAt?: string; cancelledAt?: string; by?: string;
}

/** The site price of a Trade Me price: SITE_DISCOUNT less, never under $1. */
export const sitePrice = (tm: number) => Math.max(1, Math.round((tm - SITE_DISCOUNT) * 100) / 100);

export const newRef = () => `W-${(parseInt(randomBytes(4).toString("hex"), 16) % 900000 + 100000)}`;

export async function loadSiteOrders(): Promise<SiteOrder[]> {
  return ((await getKvClient().get<SiteOrder[]>(SITE_ORDERS_KEY)) || []);
}

export async function saveSiteOrders(orders: SiteOrder[]) {
  await getKvClient().set(SITE_ORDERS_KEY, orders);
}

export const clip = (v: unknown, n: number) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, n);
