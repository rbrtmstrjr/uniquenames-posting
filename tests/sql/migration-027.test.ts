import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { freshDb, one } from "../helpers/pglite";

// 027 adds names per reel: settings.reel_name_count (15 to 30, null = Random) and slide positions up to 31 (it was 20).
const stripSupabase = (sql: string) => sql.replace(/-- @supabase-only begin[\s\S]*?-- @supabase-only end/g, "");
const read = (...p: string[]) => readFileSync(join(process.cwd(), ...p), "utf8");
const v1raw = read("tests", "sql", "fixtures", "schema-v1.sql");
const NAMES = [
  "002_v2.sql", "003_post_fonts.sql", "004_subject_age.sql", "005_reels.sql", "006_reel_voices.sql", "007_reel_themes.sql",
  "008_reel_playbook.sql", "009_captions.sql", "010_cta_card.sql", "011_az_series.sql", "012_two_styles.sql", "013_letter_posts.sql",
  "014_reel_formats.sql", "015_name_nest.sql", "016_swap_card_name.sql", "017_initials_posts.sql", "018_names_pdf.sql", "019_shop.sql",
  "020_one_claim.sql", "021_facebook_posting.sql", "022_autopilot.sql", "023_front_card.sql", "024_us_names_shop.sql", "025_remove_reels.sql",
  "026_name_reels.sql",
];
const RAW = NAMES.map((m) => read("supabase", "migrations", m));
const m027 = stripSupabase(read("supabase", "migrations", "027_reel_name_count.sql"));

/** The live database through 026 (plain PGlite: no Supabase-only blocks). */
async function liveDb(upTo = NAMES.length) {
  const db = new PGlite();
  for (const sql of [v1raw, ...RAW.slice(0, upTo)]) await db.exec(stripSupabase(sql));
  return db;
}
async function db027() {
  const db = await liveDb();
  await db.exec(m027);
  return db;
}
const rows = async <T = Record<string, unknown>>(db: PGlite, sql: string, params: unknown[] = []) => (await db.query<T>(sql, params)).rows;

async function aReel(db: PGlite): Promise<string> {
  const { id } = await one<{ id: string }>(db, `insert into name_reels (gender, style, title, follow_line, voice_id, status)
    values ('girl', 'single', 'Unique baby girl names', 'Follow us.', 'AbCdEf1234567890', 'making') returning id`);
  return id;
}
const addSlide = (db: PGlite, reel: string, position: number) => db.query(
  `insert into name_reel_slides (reel_id, position, kind, spoken, prompt, seed) values ($1, $2::int, 'name', 's', 'p', 1)`, [reel, position]);

/** The settings column and the two checks, as the database describes them. */
async function shape(db: PGlite) {
  return {
    column: await rows(db, `select data_type, is_nullable, column_default from information_schema.columns
      where table_schema = 'public' and table_name = 'settings' and column_name = 'reel_name_count'`),
    checks: await rows(db, `select conname, pg_get_constraintdef(oid) def from pg_constraint
      where conname in ('settings_reel_name_count_check', 'name_reel_slides_position_check') order by 1`),
  };
}

describe("027_reel_name_count.sql on the live database (v1 + 002..026)", () => {
  it("adds settings.reel_name_count: null (Random) by default, 15 to 30 allowed, anything else refused", async () => {
    const db = await db027();
    expect(await one(db, `select reel_name_count from settings where id = 1`)).toEqual({ reel_name_count: null });
    for (const n of [15, 22, 30]) await db.query(`update settings set reel_name_count = $1 where id = 1`, [n]);
    for (const n of [14, 31, 8]) await expect(db.query(`update settings set reel_name_count = $1 where id = 1`, [n])).rejects.toThrow(/reel_name_count/);
    await db.query(`update settings set reel_name_count = null where id = 1`);
  });

  it("lets a reel's slides go up to position 31, not past it", async () => {
    const before = await liveDb();
    const old = await aReel(before);
    await expect(addSlide(before, old, 21)).rejects.toThrow(/position/); // 026 stopped at 20
    const db = await db027();
    const reel = await aReel(db);
    for (const p of [0, 20, 21, 31]) await addSlide(db, reel, p);
    await expect(addSlide(db, reel, 32)).rejects.toThrow(/position/);
    await expect(addSlide(db, reel, -1)).rejects.toThrow(/position/);
  });

  it("is safe to run twice, with the setting and the slides kept", async () => {
    const db = await db027();
    await db.query(`update settings set reel_name_count = 24 where id = 1`);
    const reel = await aReel(db);
    await addSlide(db, reel, 31);
    const before = await shape(db);
    await db.exec(m027);
    expect(await shape(db)).toEqual(before);
    expect(await one(db, `select reel_name_count from settings where id = 1`)).toEqual({ reel_name_count: 24 });
    expect(await one(db, `select count(*)::int n from name_reel_slides where reel_id = $1`, [reel])).toEqual({ n: 1 });
  });

  it("stops with a clear message on a database without 026", async () => {
    const db = await liveDb(NAMES.length - 1);
    await expect(db.exec(m027)).rejects.toThrow(/027_reel_name_count\.sql needs 026_name_reels\.sql first/);
    expect(await rows(db, `select 1 from information_schema.columns where table_name = 'settings' and column_name = 'reel_name_count'`)).toEqual([]);
  });

  it("changes nothing on a fresh schema.sql project, which has the same column and checks", async () => {
    const fresh = await freshDb();
    const before = await shape(fresh);
    expect(before).toEqual(await shape(await db027()));
    await fresh.exec(m027);
    expect(await shape(fresh)).toEqual(before);
  });

  it("schema.sql lists 027 in its header", () => {
    expect(read("supabase", "schema.sql").split("\n").slice(0, 4).join("\n")).toMatch(/026_name_reels\.sql then 027_reel_name_count\.sql/);
  });
});
