import { neon } from "@neondatabase/serverless";

// 上新 (owner 2026-12-16: 上新卡片…一步步引导图片 标题 价格 描述 也可以AI参考，让上新的过程更容易): a car someone is
// putting up, step by step on /new. "submitted" hands it to the driftae-ops server, which makes the Trade Me listing
// draft and its 上新 approval card (`dt trademe new-from-ledger`); nothing goes on Trade Me before a person taps 上新.

export type NewListing = {
  id: number; status: "draft" | "submitted" | "requested" | "listed" | "failed";
  photos: string[]; brand: string | null; model: string | null; year: string | null; colour: string | null;
  scale: string | null; ref: string | null; title: string | null; price: number | null; cost_cny: number | null;
  car_text: string | null; by: string; note: string | null; listing_id: number | null; created_at: string; updated_at: string;
};

function client() {
  const url = process.env.DATABASE_URL || process.env.POSTGRES_URL;
  if (!url) throw new Error("DATABASE_NOT_CONFIGURED");
  return neon(url);
}

let ready = false;
async function sql() {
  const q = client();
  if (ready) return q;
  await q`CREATE TABLE IF NOT EXISTS new_listings (
    id bigserial PRIMARY KEY, status text NOT NULL DEFAULT 'draft', photos jsonb NOT NULL DEFAULT '[]',
    brand text, model text, year text, colour text, scale text, ref text, title text, price numeric(10,2),
    cost_cny numeric(10,2), car_text text, by text NOT NULL, note text, listing_id bigint,
    created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now())`;
  ready = true;
  return q;
}

const ts = (col: string) => `to_char(${col} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')`;
const COLS = `id, status, photos, brand, model, year, colour, scale, ref, title, price::float AS price, cost_cny::float AS cost_cny,
  car_text, by, note, listing_id, ${ts("created_at")} AS created_at, ${ts("updated_at")} AS updated_at`;

export async function listNewListings(status?: string): Promise<NewListing[]> {
  const q = await sql();
  return (status
    ? await q.query(`SELECT ${COLS} FROM new_listings WHERE status = $1 ORDER BY id`, [status])
    : await q.query(`SELECT ${COLS} FROM new_listings ORDER BY id DESC LIMIT 30`)) as NewListing[];
}

export type Fields = Pick<NewListing, "photos" | "brand" | "model" | "year" | "colour" | "scale" | "ref" | "title" | "price" | "cost_cny" | "car_text">;

export async function saveNewListing(id: number | null, f: Fields, by: string, submit: boolean): Promise<number> {
  const q = await sql();
  const status = submit ? "submitted" : "draft";
  if (id) {
    const rows = await q`UPDATE new_listings SET photos = ${JSON.stringify(f.photos)}::jsonb, brand = ${f.brand}, model = ${f.model},
      year = ${f.year}, colour = ${f.colour}, scale = ${f.scale}, ref = ${f.ref}, title = ${f.title}, price = ${f.price},
      cost_cny = ${f.cost_cny}, car_text = ${f.car_text}, status = ${status}, updated_at = now()
      WHERE id = ${id} AND status IN ('draft', 'failed') RETURNING id`;
    if (!rows.length) throw new Error("ALREADY_SUBMITTED");
    return id;
  }
  const rows = await q`INSERT INTO new_listings (photos, brand, model, year, colour, scale, ref, title, price, cost_cny, car_text, by, status)
    VALUES (${JSON.stringify(f.photos)}::jsonb, ${f.brand}, ${f.model}, ${f.year}, ${f.colour}, ${f.scale}, ${f.ref}, ${f.title},
            ${f.price}, ${f.cost_cny}, ${f.car_text}, ${by}, ${status}) RETURNING id`;
  return Number(rows[0].id);
}

export async function setNewListingStatus(id: number, status: NewListing["status"], note: string | null, listingId: number | null) {
  const q = await sql();
  await q`UPDATE new_listings SET status = ${status}, note = ${note}, listing_id = COALESCE(${listingId}, listing_id), updated_at = now() WHERE id = ${id}`;
}
