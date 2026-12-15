import { NextRequest, NextResponse } from "next/server";
import { isAuthenticated } from "@/lib/session";

export const maxDuration = 60;

// A screenshot of cars bought (owner 2026-12-13: 库存登记一台车还是不能上传读截屏): Stella's list, a 淘宝 / 闲鱼 order, a
// chat with prices → each car and the yuan paid for it, for the /stock page to list and the person to check before
// saving. Read by 百炼 qwen3-vl-plus like /api/orders/read-receipt; the picture is not kept. A price it can't read is null.
const PROMPT =
  "这是一张模型车进货的截图（供货人发的清单、淘宝 / 闲鱼订单或聊天记录）。列出里面每一台车和它的人民币进货价（单价）。" +
  "同一款买了几台就写数量。看不清的价格写 null，不要猜。" +
  '只回 JSON：{"cars": [{"model": "车型，照截图写，含颜色 / 编号", "brand": "品牌或 null", "scale": "比例如 1:18 或 null", ' +
  '"cny": 单价数字或 null, "qty": 数量}], "day": "截图上的日期 YYYY-MM-DD；截图上没写年份或没有日期就写 null"}';

type Car = { model: string; brand: string | null; scale: string | null; cny: number | null };

async function ask(image: string): Promise<{ cars: Car[]; day: string | null }> {
  const res = await fetch(
    `https://${process.env.DASHSCOPE_WORKSPACE_ID}.cn-beijing.maas.aliyuncs.com/compatible-mode/v1/chat/completions`,
    {
      method: "POST",
      headers: { Authorization: `Bearer ${process.env.DASHSCOPE_API_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model: "qwen3-vl-plus",
        messages: [{ role: "user", content: [{ type: "image_url", image_url: { url: image } }, { type: "text", text: PROMPT }] }],
      }),
      signal: AbortSignal.timeout(40000),
    }
  );
  if (!res.ok) throw new Error(`DashScope ${res.status}`);
  const text: string = (await res.json())?.choices?.[0]?.message?.content ?? "";
  const json = JSON.parse(text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1));
  const str = (v: unknown, n: number) => (typeof v === "string" && v.trim() ? v.trim().slice(0, n) : null);
  const cars: Car[] = [];
  for (const c of Array.isArray(json.cars) ? json.cars.slice(0, 50) : []) {
    const model = str(c?.model, 120);
    if (!model) continue;
    const cny = Number(c.cny), qty = Math.min(20, Math.max(1, Math.round(Number(c.qty)) || 1));
    for (let i = 0; i < qty; i++)
      cars.push({ model, brand: str(c.brand, 40), scale: str(c.scale, 10), cny: Number.isFinite(cny) && cny > 0 ? Math.round(cny * 100) / 100 : null });
  }
  // a picture without a year came back as some other year (11-23 → 2023-11-23): only a day in the last year counts
  const today = new Date().toISOString().slice(0, 10), yearAgo = new Date(Date.now() - 365 * 86400000).toISOString().slice(0, 10);
  const day = typeof json.day === "string" && /^\d{4}-\d{2}-\d{2}$/.test(json.day) && json.day <= today && json.day >= yearAgo ? json.day : null;
  return { cars, day };
}

export async function POST(request: NextRequest) {
  if (!isAuthenticated(request)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!process.env.DASHSCOPE_API_KEY || !process.env.DASHSCOPE_WORKSPACE_ID)
    return NextResponse.json({ error: "读图还没配置好" }, { status: 500 });
  const { image } = await request.json().catch(() => ({}));
  if (typeof image !== "string" || !image.startsWith("data:image/") || image.length > 3_000_000)
    return NextResponse.json({ error: "图片不对或太大" }, { status: 400 });
  for (let i = 0; i < 2; i++) {
    try {
      const r = await ask(image);
      if (r.cars.length) return NextResponse.json(r);
    } catch (e) {
      console.error("stock read-screenshot:", e);
    }
  }
  return NextResponse.json({ error: "没读出车来，请手填" }, { status: 502 });
}
