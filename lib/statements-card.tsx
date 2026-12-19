import { ImageResponse } from "next/og";
import type { BsLine, IncomeMonth, Statements } from "@/lib/statements";

// The 报表 as one PNG for the bots (`dt orders statements --card`, owner 2026-12-07: claude 给的这个格式的利润表和资产负债表
// 你怎么没有呢): the same pictures as /report — 利润瀑布 (累计), 每月净利润, 资产 = 负债 + 净资产 — drawn with divs.

const W = 1080, PAD = 48;
const C = { bg: "#f8fafc", card: "#ffffff", ink: "#0f172a", text: "#334155", sub: "#94a3b8", line: "#e2e8f0",
  in: "#3b82f6", cost: "#f43f5e", total: "#10b981", loss: "#e11d48", soft: "#c7eee0" };
const ASSET = ["#3b82f6", "#0ea5e9", "#f59e0b", "#fbbf24"], OWE = ["#f43f5e", "#fb7185", "#fda4af"];
const OWN = ["#10b981", "#34d399", "#6ee7b7", "#a7f3d0", "#d1fae5"];

const short = (n: number) => {
  const a = Math.abs(n), s = n < 0 ? "−" : "";
  return a >= 10000 ? `${s}¥${(a / 10000).toFixed(1)}万` : `${s}¥${Math.round(a).toLocaleString("zh-CN")}`;
};
const nzTime = (iso: string) =>
  new Date(iso).toLocaleString("zh-CN", { timeZone: "Pacific/Auckland", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false });

async function font(text: string, weight: number) {
  const chars = Array.from(new Set(Array.from(text))).join("");
  const css = await (await fetch(`https://fonts.googleapis.com/css2?family=Noto+Sans+SC:wght@${weight}&text=${encodeURIComponent(chars)}`)).text();
  const url = css.match(/src: url\((.+?)\) format\('(opentype|truetype)'\)/)?.[1];
  if (!url) throw new Error("font");
  return (await fetch(url)).arrayBuffer();
}

type Bar = { label: string; from: number; to: number; color: string; value: string; bold?: boolean };

function waterfall(m: IncomeMonth): Bar[] {
  const steps: [string, number, boolean][] = [["收入", m.revenue, true], ["进货", -m.purchase, false], ["空运", -m.air, false],
    ["快递", -m.courier, false], ["Trade Me", -m.fee, false], ["毛利", m.gp, true], ["运营费用", -m.opex, false],
    ...(m.writeoff ? [["存货减记", -m.writeoff, false] as [string, number, boolean]] : []), ["汇兑", m.fx + m.fxHeld, false], ["净利润", m.net, true]];
  let run = 0;
  return steps.map(([label, v, total], i) => {
    const from = total ? 0 : run, to = total ? v : run + v;
    run = to;
    const color = total ? (v < 0 ? C.loss : i === 0 ? C.in : C.total) : v < 0 ? C.cost : C.total;
    return { label, from, to, color, value: v ? short(v) : "—", bold: total };
  });
}

/** Columns of floating bars in a box `h` tall: each bar from `from` to `to`, its value above, its label below. */
function Bars({ bars, h, width }: { bars: Bar[]; h: number; width: number }) {
  const hi = Math.max(1, ...bars.map((b) => Math.max(b.from, b.to))), lo = Math.min(0, ...bars.map((b) => Math.min(b.from, b.to)));
  const top = 34, plot = h - top - 44, y = (v: number) => top + ((hi - v) / (hi - lo)) * plot;
  const col = width / bars.length, bw = Math.min(72, col * 0.62);
  return (
    <div style={{ display: "flex", position: "relative", width, height: h }}>
      <div style={{ position: "absolute", left: 0, top: y(0), width, height: 2, background: C.line }} />
      {bars.map((b, i) => {
        const y1 = y(Math.max(b.from, b.to)), bh = Math.max(3, Math.abs(y(b.from) - y(b.to))), x = i * col + (col - bw) / 2;
        return (
          <div key={i} style={{ display: "flex" }}>
            <div style={{ position: "absolute", left: x - 20, width: bw + 40, top: y1 - 30, display: "flex", justifyContent: "center",
              fontSize: 19, fontWeight: b.bold ? 700 : 400, color: b.color === C.loss || b.color === C.cost ? C.loss : C.text }}>{b.value}</div>
            <div style={{ position: "absolute", left: x, top: y1, width: bw, height: bh, background: b.color, borderRadius: 6,
              opacity: b.from === b.to ? 0.3 : 1 }} />
            <div style={{ position: "absolute", left: i * col, width: col, top: h - 34, display: "flex", justifyContent: "center",
              fontSize: 19, fontWeight: b.bold ? 700 : 400, color: b.bold ? C.ink : C.sub }}>{b.label}</div>
          </div>
        );
      })}
    </div>
  );
}

/** The 报表 as a PNG (the same pictures as /report). */
export async function statementsCard(s: Statements) {
  const t = s.income.total, b = s.balance, now = s.income.months[0];
  const months = s.income.months.slice(0, 8).reverse();
  const monthBars: Bar[] = months.map((m) => ({ label: `${Number(m.month.slice(5))}月${m.open ? "*" : ""}`, from: 0, to: m.net,
    color: m.net < 0 ? C.loss : C.total, value: short(m.net) }));
  const seg = (lines: BsLine[], colors: string[]) => lines.map((l, i) => ({ l, color: colors[i % colors.length] })).filter((x) => x.l.cny > 0);
  const assets = seg(b.assets, ASSET), owe = seg(b.liabilities, OWE);
  const net = b.equityTotal, right = [...owe, ...(net > 0 ? [{ l: { label: "净资产", cny: net } as BsLine, color: C.total }] : [])];
  const own = b.equity.map((l, i) => ({ l, color: l.cny < 0 ? C.loss : OWN[i % OWN.length] }));
  const max = Math.max(1, b.assetsTotal, b.liabilitiesTotal + Math.max(0, net));
  const kpis: [string, number][] = [["累计净利润", t.net], [`本月净利润${now ? `（${Number(now.month.slice(5))}月）` : ""}`, now?.net ?? 0],
    ["资产", b.assetsTotal], ["净资产", net]];
  const title = "DRIFTAE 报表 · 人民币";
  const sub = `截至 ${nzTime(s.asOf)} · 卖车按当天汇率 · 纽币每周一、四重估 · ${s.rateDay.slice(5)} spot ${s.rate}`;
  const foot = "利润表只算成本填齐的单（* = 那个月有没算清的单）。点开看大图：账本网页 → 报表。";

  const COL_H = 420, H = PAD + 100 + 150 + 24 + 480 + 24 + 330 + 24 + 640 + 60 + PAD;
  const allText = [title, sub, foot, ...kpis.map((k) => k[0]), ...[...waterfall(t), ...monthBars].flatMap((x) => [x.label, x.value]),
    ...[...assets, ...owe, ...own].map((x) => x.l.label + short(x.l.cny)), ...kpis.map((k) => short(k[1])),
    "📈 利润表 · 累计", "每月净利润", "⚖️ 资产负债表（今天）", "资产", "负债 + 净资产", "资产有什么", "欠谁的", "不欠谁", "净资产从哪来", "=",
    "0123456789¥万.,−—*月（）"].join("");
  const [regular, bold] = await Promise.all([font(allText, 400), font(allText, 700)]);
  const box = { display: "flex", flexDirection: "column" as const, background: C.card, borderRadius: 18, padding: "22px 26px", border: `2px solid ${C.line}` };
  const inner = W - PAD * 2 - 56;

  const Column = ({ title: ttl, total, parts }: { title: string; total: number; parts: { l: BsLine; color: string }[] }) => (
    <div style={{ display: "flex", flexDirection: "column", alignItems: "center", width: 190 }}>
      <div style={{ fontSize: 22, fontWeight: 700, color: C.text, height: 36 }}>{ttl}</div>
      <div style={{ display: "flex", flexDirection: "column-reverse", width: 190, height: COL_H, background: "#f1f5f9", borderRadius: 12, overflow: "hidden" }}>
        {parts.map(({ l, color }) => {
          const hh = (l.cny / max) * COL_H;
          return (
            <div key={l.label} style={{ display: "flex", height: hh, background: color, alignItems: "center", justifyContent: "center",
              color: "#fff", fontSize: 19, fontWeight: 700 }}>{hh > 34 ? short(l.cny) : ""}</div>
          );
        })}
      </div>
      <div style={{ fontSize: 28, fontWeight: 700, color: C.ink, marginTop: 10 }}>{short(total)}</div>
    </div>
  );
  const Legend = ({ title: ttl, items, empty }: { title: string; items: { l: BsLine; color: string }[]; empty?: string }) => (
    <div style={{ display: "flex", flexDirection: "column", marginBottom: 16 }}>
      <div style={{ fontSize: 21, fontWeight: 700, color: C.ink, marginBottom: 6 }}>{ttl}</div>
      {!items.length && <div style={{ fontSize: 19, color: C.sub }}>{empty}</div>}
      {items.map(({ l, color }) => (
        <div key={l.label} style={{ display: "flex", alignItems: "center", fontSize: 19, height: 32 }}>
          <div style={{ width: 14, height: 14, borderRadius: 4, background: color, marginRight: 10 }} />
          <div style={{ display: "flex", flex: 1, color: C.text }}>{l.label}</div>
          <div style={{ display: "flex", fontWeight: 700, color: l.cny < 0 ? C.loss : C.ink }}>{short(l.cny)}</div>
        </div>
      ))}
    </div>
  );

  return new ImageResponse(
    (
      <div style={{ width: W, height: H, display: "flex", flexDirection: "column", background: C.bg, padding: PAD, fontFamily: "NotoSC", color: C.text }}>
        <div style={{ display: "flex", flexDirection: "column", height: 100 }}>
          <div style={{ fontSize: 44, fontWeight: 700, color: C.ink }}>{title}</div>
          <div style={{ fontSize: 20, color: C.sub, marginTop: 6 }}>{sub}</div>
        </div>
        <div style={{ display: "flex", gap: 14, height: 150 }}>
          {kpis.map(([label, v]) => (
            <div key={label} style={{ ...box, flex: 1, justifyContent: "center" }}>
              <div style={{ fontSize: 19, color: C.sub }}>{label}</div>
              <div style={{ fontSize: 38, fontWeight: 700, color: v < 0 ? C.loss : C.ink, marginTop: 6 }}>{short(v)}</div>
            </div>
          ))}
        </div>
        <div style={{ ...box, marginTop: 24, height: 480 }}>
          <div style={{ fontSize: 24, fontWeight: 700, color: C.ink, height: 40 }}>📈 利润表 · 累计</div>
          <Bars bars={waterfall(t)} h={390} width={inner} />
        </div>
        <div style={{ ...box, marginTop: 24, height: 330 }}>
          <div style={{ fontSize: 24, fontWeight: 700, color: C.ink, height: 40 }}>每月净利润</div>
          <Bars bars={monthBars} h={250} width={inner} />
        </div>
        <div style={{ ...box, marginTop: 24, height: 640, flexDirection: "row" }}>
          <div style={{ display: "flex", flexDirection: "column" }}>
            <div style={{ fontSize: 24, fontWeight: 700, color: C.ink, height: 50 }}>⚖️ 资产负债表（今天）</div>
            <div style={{ display: "flex", alignItems: "flex-start" }}>
              <Column title="资产" total={b.assetsTotal} parts={assets} />
              <div style={{ display: "flex", fontSize: 40, color: C.sub, width: 50, justifyContent: "center", marginTop: 220 }}>=</div>
              <Column title="负债 + 净资产" total={b.liabilitiesTotal + net} parts={right} />
            </div>
          </div>
          <div style={{ display: "flex", flexDirection: "column", flex: 1, marginLeft: 36, marginTop: 50 }}>
            <Legend title="资产有什么" items={assets} />
            <Legend title="欠谁的" items={owe} empty="不欠谁" />
            <Legend title={`净资产从哪来`} items={own} />
          </div>
        </div>
        <div style={{ fontSize: 18, color: C.sub, marginTop: 22 }}>{foot}</div>
      </div>
    ),
    { width: W, height: H, emoji: "twemoji", fonts: [{ name: "NotoSC", data: regular, weight: 400 }, { name: "NotoSC", data: bold, weight: 700 }] },
  );
}
