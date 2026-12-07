import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { freshDb, one } from "../helpers/pglite";

// 026 adds Name Reels: the tables name_reels + name_reel_slides, names.name_reel_id, the ElevenLabs voice settings, the
// bucket 'name-reels', claim_next_name_reel_step(), requeue_stuck_name_reels() and a claim_next_job that hands out cards
// first and then reel steps ({kind: 'reel', job, autopilot}). schema.sql gives a fresh project the same database.
const stripSupabase = (sql: string) => sql.replace(/-- @supabase-only begin[\s\S]*?-- @supabase-only end/g, "");
const read = (...p: string[]) => readFileSync(join(process.cwd(), ...p), "utf8");
const v1raw = read("tests", "sql", "fixtures", "schema-v1.sql");
const NAMES = [
  "002_v2.sql", "003_post_fonts.sql", "004_subject_age.sql", "005_reels.sql", "006_reel_voices.sql", "007_reel_themes.sql",
  "008_reel_playbook.sql", "009_captions.sql", "010_cta_card.sql", "011_az_series.sql", "012_two_styles.sql", "013_letter_posts.sql",
  "014_reel_formats.sql", "015_name_nest.sql", "016_swap_card_name.sql", "017_initials_posts.sql", "018_names_pdf.sql", "019_shop.sql",
  "020_one_claim.sql", "021_facebook_posting.sql", "022_autopilot.sql", "023_front_card.sql", "024_us_names_shop.sql", "025_remove_reels.sql",
];
const RAW = NAMES.map((m) => read("supabase", "migrations", m));
const m025raw = RAW[RAW.length - 1];
const m025 = stripSupabase(m025raw);
const m026raw = read("supabase", "migrations", "026_name_reels.sql");
const m026 = stripSupabase(m026raw);
const m027raw = read("supabase", "migrations", "027_reel_name_count.sql");
const SIG = "public.claim_next_job(boolean, boolean, boolean)";
const NEW_TABLES = ["name_reels", "name_reel_slides"];

const SUPABASE = `
  create role anon; create role authenticated; create role service_role;
  create schema storage;
  create table storage.buckets (id text primary key, name text not null, public boolean not null default false);
  create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text references storage.buckets (id), name text not null);
  alter table storage.objects enable row level security;
  create publication supabase_realtime;`;

/** The live database through 025 (plain PGlite: no Supabase-only blocks). */
async function liveDb(upTo = NAMES.length) {
  const db = new PGlite();
  for (const sql of [v1raw, ...RAW.slice(0, upTo)]) await db.exec(stripSupabase(sql));
  return db;
}
/** The live database through 025 and 026 (026 applied). */
async function db026() {
  const db = await liveDb();
  await db.exec(m026);
  return db;
}
async function supabaseLiveDb() {
  const db = new PGlite();
  await db.exec(SUPABASE);
  for (const sql of [v1raw, ...RAW]) await db.exec(sql);
  return db;
}
async function supabaseFreshDb() {
  const db = new PGlite();
  await db.exec(SUPABASE);
  await db.exec(read("supabase", "schema.sql"));
  return db;
}

const rows = async <T = Record<string, unknown>>(db: PGlite, sql: string, params: unknown[] = []) => (await db.query<T>(sql, params)).rows;
type Slide = { id: string; position: number; kind: string; voice_path: string | null; photo_path: string | null };
type Reel = { id: string; status: string; attempts: number; claimed_at: string | null; version: number };
type Step = { step: string; voice_id?: string; reel?: Reel; slides?: Slide[] };
type Job = { kind: string; job?: Step; autopilot: boolean } | null;
const claim = async (db: PGlite, comfy = true, requeue = true) =>
  (await one<{ r: Job }>(db, `select public.claim_next_job(p_comfy_ok => $1, p_music => true, p_requeue => $2) r`, [comfy, requeue])).r;
const step = async (db: PGlite, comfy = true) => (await one<{ r: Step | null }>(db, `select public.claim_next_name_reel_step($1) r`, [comfy])).r;

let n = 0;
const uid = () => `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`;
async function theme(db: PGlite) {
  return (await one<{ id: string }>(db, `insert into themes (title, gender, backdrop, outfit, props, lighting, palette) values ($1,'boy','b','o','p','l','c') returning id`, [`T ${uid()}`])).id;
}
async function card(db: PGlite) {
  const id = uid();
  await db.query(`insert into cards (id, theme_id, kind, name, meaning, shot, prompt, seed, status, queued_at)
    values ($1, $2, 'preview', 'P', 'm', 's', 'p', 1, 'queued', now())`, [id, await theme(db)]);
  return id;
}
/** A reel with 3 slides (hook, name, closing) and the given things already done. */
async function reel(db: PGlite, o: { voice?: boolean; photos?: number; music?: boolean; video?: boolean; status?: string; createdAgo?: string;
  claimedAgo?: string | null; attempts?: number; error?: string | null } = {}) {
  const id = uid();
  await db.query(`insert into name_reels (id, gender, style, title, follow_line, status, created_at, claimed_at, attempts, error, music_path, video_path)
    values ($1, 'girl', 'single', 'T', 'F', $2, now() - $3::interval, now() - $4::interval, $5, $6, $7, $8)`,
  [id, o.status ?? "making", o.createdAgo ?? "0 seconds", o.claimedAgo ?? null, o.attempts ?? 0, o.error ?? null,
    o.music ? `${id}/music.wav` : null, o.video ? `${id}/video.mp4` : null]);
  const kinds = ["hook", "name", "closing"];
  for (let p = 0; p < 3; p++) {
    await db.query(`insert into name_reel_slides (reel_id, position, kind, spoken, prompt, seed, voice_path, photo_path)
      values ($1, $2::int, $3, 's', 'p', $2::int, $4, $5)`, [id, p, kinds[p], o.voice ? `${id}/v${p}.mp3` : null, p < (o.photos ?? 0) ? `${id}/p${p}.jpg` : null]);
  }
  return id;
}

/** The whole public schema, to compare a fresh schema.sql with the migrated chain. */
async function shape(db: PGlite) {
  return {
    columns: await rows(db, `select table_name, column_name, data_type, is_nullable, column_default, numeric_precision, numeric_scale
      from information_schema.columns where table_schema = 'public' order by 1, 2`),
    constraints: await rows(db, `select conrelid::regclass::text t, conname, pg_get_constraintdef(oid) def from pg_constraint
      where connamespace = 'public'::regnamespace order by 1, 2`),
    indexes: await rows(db, `select tablename, indexname, indexdef from pg_indexes where schemaname = 'public' order by 1, 2`),
    triggers: await rows(db, `select tgrelid::regclass::text t, tgname, pg_get_triggerdef(oid) def from pg_trigger
      where not tgisinternal and tgrelid::regclass::text not like 'storage.%' order by 1, 2`),
    functions: (await rows<{ proname: string; args: string; def: string }>(db, `select p.proname, pg_get_function_identity_arguments(p.oid) args,
      pg_get_functiondef(p.oid) def from pg_proc p where p.pronamespace = 'public'::regnamespace order by 1, 2`))
      .map((r) => ({ ...r, def: r.def.replace(/\r\n/g, "\n") })),
    types: await rows(db, `select typname from pg_type where typnamespace = 'public'::regnamespace and typtype <> 'b' order by 1`),
  };
}
async function supabaseShape(db: PGlite) {
  return {
    policies: await rows(db, `select schemaname, tablename, policyname, cmd, roles::text, qual, with_check from pg_policies order by 1, 2, 3`),
    realtime: await rows(db, `select tablename from pg_publication_tables where pubname = 'supabase_realtime' order by 1`),
    tables: await rows(db, `select relname, relrowsecurity, relreplident, coalesce(relacl::text, '') acl from pg_class
      where relnamespace = 'public'::regnamespace and relkind = 'r' order by 1`),
    functions: await rows(db, `select p.proname, pg_get_function_identity_arguments(p.oid) args, coalesce(p.proacl::text, '') acl
      from pg_proc p where p.pronamespace = 'public'::regnamespace order by 1, 2`),
  };
}
const claimSignature = (db: PGlite) => one(db, `select p.oid::regprocedure::text sig, pg_get_function_arguments(p.oid) args,
  pg_get_function_result(p.oid) result, p.prosecdef, p.provolatile, l.lanname from pg_proc p join pg_language l on l.oid = p.prolang
  where p.oid = '${SIG}'::regprocedure`);

// ------------------------------------------------------------------ the migration on the live database
describe("026_name_reels.sql on the live database (v1 + 002..025)", () => {
  it("creates the tables, columns, index, checks and functions", async () => {
    const db = await db026();
    const cols = (await rows<{ table_name: string; column_name: string }>(db, `select table_name, column_name from information_schema.columns
      where table_schema = 'public' and (table_name = any($1) or (table_name = 'names' and column_name = 'name_reel_id')
        or (table_name = 'settings' and column_name in ('elevenlabs_voice_id', 'voice_sample_path', 'voice_sample_voice_id', 'voice_sample_claimed_at',
          'voice_sample_error')))`, [NEW_TABLES]))
      .map((c) => `${c.table_name}.${c.column_name}`);
    expect(cols.filter((c) => c.startsWith("name_reels.")).length).toBe(32);
    expect(cols.filter((c) => c.startsWith("name_reel_slides.")).length).toBe(18);
    expect(cols).toEqual(expect.arrayContaining(["names.name_reel_id", "settings.elevenlabs_voice_id", "settings.voice_sample_path",
      "settings.voice_sample_voice_id", "settings.voice_sample_claimed_at", "settings.voice_sample_error"]));
    expect(await one(db, `select indexname from pg_indexes where indexname = 'names_name_reel_id'`)).toEqual({ indexname: "names_name_reel_id" });
    expect((await rows<{ proname: string }>(db, `select proname from pg_proc where proname in ('claim_next_name_reel_step', 'requeue_stuck_name_reels') order by 1`)).map((r) => r.proname))
      .toEqual(["claim_next_name_reel_step", "requeue_stuck_name_reels"]);
    expect(await claimSignature(db)).toEqual({ sig: "claim_next_job(boolean,boolean,boolean)", args: "p_comfy_ok boolean, p_music boolean, p_requeue boolean",
      result: "jsonb", prosecdef: false, provolatile: "v", lanname: "plpgsql" });
    expect(await rows(db, `select to_regclass('public.reels') r`)).toEqual([{ r: null }]);

    // the checks
    const t = await theme(db);
    const bad = async (sql: string, p: unknown[] = []) => expect(db.query(sql, p)).rejects.toThrow();
    await bad(`insert into name_reels (gender, style, title, follow_line) values ('x', 'single', 't', 'f')`);
    await bad(`insert into name_reels (gender, style, title, follow_line) values ('boy', 'three', 't', 'f')`);
    await bad(`insert into name_reels (gender, style, title, follow_line) values ('boy', 'single', '', 'f')`);
    await bad(`insert into name_reels (gender, style, title, follow_line, letter) values ('boy', 'single', 't', 'f', 'ab')`);
    await bad(`insert into name_reels (gender, style, title, follow_line, status) values ('boy', 'single', 't', 'f', 'queued')`);
    await bad(`insert into name_reels (gender, style, title, follow_line, fb_state) values ('boy', 'single', 't', 'f', 'done')`);
    await bad(`insert into name_reels (gender, style, title, follow_line, error) values ('boy', 'single', 't', 'f', $1)`, ["x".repeat(301)]);
    const ok = await reel(db);
    await bad(`insert into name_reel_slides (reel_id, position, kind, spoken, prompt, seed) values ($1, 21, 'name', 's', 'p', 1)`, [ok]);
    await bad(`insert into name_reel_slides (reel_id, position, kind, spoken, prompt, seed) values ($1, 5, 'intro', 's', 'p', 1)`, [ok]);
    await bad(`insert into name_reel_slides (reel_id, position, kind, spoken, prompt, seed) values ($1, 0, 'name', 's', 'p', 1)`, [ok]); // unique (reel_id, position)
    await bad(`update settings set elevenlabs_voice_id = 'short' where id = 1`);
    await bad(`update settings set voice_sample_error = $1 where id = 1`, ["x".repeat(301)]);
    await db.query(`update settings set voice_sample_error = $1 where id = 1`, ["x".repeat(300)]);
    await db.query(`update settings set voice_sample_error = null where id = 1`);
    await db.query(`update settings set elevenlabs_voice_id = 'EXAVITQu4vr4xnSDxMaL' where id = 1`);
    expect(await one(db, `select music_seed >= 0 as ok, version, attempts, status from name_reels where id = $1`, [ok])).toEqual({ ok: true, version: 1, attempts: 0, status: "making" });
    // the theme link is cleared when the theme goes; the slides go with their reel; names keep their row
    await db.query(`update name_reels set theme_id = $1 where id = $2`, [t, ok]);
    await db.query(`delete from themes where id = $1`, [t]);
    expect(await one(db, `select theme_id from name_reels where id = $1`, [ok])).toEqual({ theme_id: null });
    const nm = (await one<{ id: string }>(db, `insert into names (name, meaning, gender, style, name_reel_id) values ('Zed', 'm', 'boy', 'single', $1) returning id`, [ok])).id;
    await db.query(`delete from name_reels where id = $1`, [ok]);
    expect(await one(db, `select count(*)::int n from name_reel_slides`)).toEqual({ n: 0 });
    expect(await one(db, `select name_reel_id, status from names where id = $1`, [nm])).toEqual({ name_reel_id: null, status: "available" });
  });

  it("keeps updated_at current through the touch triggers", async () => {
    const db = await db026();
    const id = await reel(db);
    await db.query(`update name_reels set created_at = now() - interval '1 hour', updated_at = now() - interval '1 hour' where id = $1`, [id]);
    await db.query(`update name_reels set error = 'x' where id = $1`, [id]);
    expect(await one(db, `select updated_at > now() - interval '1 minute' as fresh from name_reels where id = $1`, [id])).toEqual({ fresh: true });
    await db.query(`update name_reel_slides set updated_at = now() - interval '1 hour' where reel_id = $1`, [id]);
    await db.query(`update name_reel_slides set version = 2 where reel_id = $1`, [id]);
    expect(await one(db, `select bool_and(updated_at > now() - interval '1 minute') as fresh from name_reel_slides where reel_id = $1`, [id])).toEqual({ fresh: true });
  });

  it("is safe to run twice, with the data kept", async () => {
    const db = await db026();
    const id = await reel(db, { voice: true, photos: 1 });
    await db.query(`update settings set elevenlabs_voice_id = 'EXAVITQu4vr4xnSDxMaL', voice_sample_path = 'voice/sample.mp3' where id = 1`);
    const before = await shape(db);
    const data = async () => ({
      reels: await rows(db, `select * from name_reels order by id`), slides: await rows(db, `select * from name_reel_slides order by id`),
      settings: await one(db, `select elevenlabs_voice_id, voice_sample_path from settings where id = 1`),
    });
    const keep = await data();
    await db.exec(m026);
    expect(await data()).toEqual(keep);
    expect(await shape(db)).toEqual(before);
    expect(keep.reels).toHaveLength(1);
    expect((keep.reels[0] as { id: string }).id).toBe(id);
  });

  it("stops with a clear message on a database without 025 (the old reels still exist)", async () => {
    const db = await liveDb(NAMES.length - 1);
    await expect(db.exec(m026)).rejects.toThrow(/026_name_reels\.sql needs 025_remove_reels\.sql first/);
    expect(await one(db, `select to_regclass('public.name_reels') r`)).toEqual({ r: null });
    const fresh = await freshDb();
    const before = await shape(fresh);
    await fresh.exec(m026); // a fresh schema.sql project already has everything: no error, no change
    expect(await shape(fresh)).toEqual(before);
  });
});

// ------------------------------------------------------------------ claim_next_job and the reel steps
describe("claim_next_job with reels: cards first", () => {
  it("returns the card while one is queued, then the reel step; null when nothing is left", async () => {
    const db = await db026();
    expect(await claim(db)).toBeNull();
    const r = await reel(db);
    const c = await card(db);
    const a = await claim(db);
    expect(a).toMatchObject({ kind: "card", job: { card: { id: c } }, autopilot: false });
    const b = await claim(db);
    expect(b).toMatchObject({ kind: "reel", job: { step: "voice", reel: { id: r, status: "making", attempts: 1 } }, autopilot: false });
    expect(Object.keys(b!).sort()).toEqual(["autopilot", "job", "kind"]);
    expect(Object.keys(b!.job!).sort()).toEqual(["reel", "slides", "step"]);
    expect(await claim(db)).toBeNull();
  });

  it("carries the Autopilot flag and still answers none while a run is going", async () => {
    const db = await db026();
    await db.exec(`insert into autopilot_runs (days, first_day) values (3, '2026-12-06')`);
    expect(await claim(db)).toEqual({ kind: "none", autopilot: true });
    await reel(db);
    expect(await claim(db)).toMatchObject({ kind: "reel", autopilot: true });
    expect(await claim(db)).toEqual({ kind: "none", autopilot: true });
  });

  it("goes voice, then photo (lowest position first), then music, then render", async () => {
    const db = await db026();
    const id = await reel(db);
    const s1 = await step(db);
    expect(s1!.step).toBe("voice");
    expect(s1!.slides!.map((s) => s.position)).toEqual([0, 1, 2]);
    expect(s1!.reel).toMatchObject({ id, attempts: 1 });
    expect(s1!.reel!.claimed_at).not.toBeNull();
    // the worker's save: voice paths, attempts and claim reset
    const save = async (sql = "") => db.query(`update name_reels set attempts = 0, claimed_at = null ${sql} where id = $1`, [id]);
    await db.query(`update name_reel_slides set voice_path = 'v' || position where reel_id = $1`, [id]);
    await save();
    const p1 = await step(db);
    expect(p1!.step).toBe("photo");
    expect(p1!.slides!.map((s) => s.position)).toEqual([0]);
    await db.query(`update name_reel_slides set photo_path = 'p0' where reel_id = $1 and position = 0`, [id]);
    await save();
    const p2 = await step(db);
    expect(p2!.slides!.map((s) => s.position)).toEqual([1]);
    await db.query(`update name_reel_slides set photo_path = 'p' || position where reel_id = $1`, [id]);
    await save();
    const m = await step(db);
    expect(m).toMatchObject({ step: "music", slides: [] });
    await save(", music_path = 'music.wav'");
    const r = await step(db);
    expect(r!.step).toBe("render");
    expect(r!.slides!.map((s) => s.position)).toEqual([0, 1, 2]);
    await save(", video_path = 'video.mp4'");
    expect(await step(db)).toBeNull();
    expect(await one(db, `select status from name_reels where id = $1`, [id])).toEqual({ status: "ready" });
  });

  it("voice hands out only the slides still without a voice line", async () => {
    const db = await db026();
    const id = await reel(db);
    await db.query(`update name_reel_slides set voice_path = 'v1' where reel_id = $1 and position = 1`, [id]);
    expect((await step(db))!.slides!.map((s) => s.position)).toEqual([0, 2]);
  });

  it("with ComfyUI closed: a photo or music reel is skipped, a voice or render reel is still claimed", async () => {
    const db = await db026();
    const photo = await reel(db, { voice: true, createdAgo: "4 minutes" });
    const music = await reel(db, { voice: true, photos: 3, createdAgo: "3 minutes" });
    expect(await claim(db, false)).toBeNull();
    expect(await rows(db, `select id from name_reels where claimed_at is not null`)).toEqual([]);
    const voice = await reel(db, { createdAgo: "2 minutes" });
    expect(await claim(db, false)).toMatchObject({ kind: "reel", job: { step: "voice", reel: { id: voice } } });
    const render = await reel(db, { voice: true, photos: 3, music: true, createdAgo: "1 minute" });
    expect(await claim(db, false)).toMatchObject({ kind: "reel", job: { step: "render", reel: { id: render } } });
    expect(await claim(db, false)).toBeNull();
    // ComfyUI opens: oldest first
    expect(await claim(db, true)).toMatchObject({ job: { step: "photo", reel: { id: photo } } });
    expect(await claim(db, true)).toMatchObject({ job: { step: "music", reel: { id: music } } });
  });

  it("the oldest reel goes first, and a claimed reel is not claimed again", async () => {
    const db = await db026();
    const old = await reel(db, { createdAgo: "2 minutes" });
    const young = await reel(db);
    expect(await claim(db)).toMatchObject({ job: { reel: { id: old } } });
    expect(await claim(db)).toMatchObject({ job: { reel: { id: young } } });
    expect(await claim(db)).toBeNull();
    expect(await rows(db, `select attempts from name_reels order by created_at`)).toEqual([{ attempts: 1 }, { attempts: 1 }]);
  });

  it("ignores reels that are ready or need attention", async () => {
    const db = await db026();
    await reel(db, { status: "attention" });
    await reel(db, { status: "ready" });
    expect(await claim(db)).toBeNull();
  });

  it("marks a finished reel ready, goes on to the next reel in the same call, and returns null with nothing to do", async () => {
    const db = await db026();
    const done = await reel(db, { voice: true, photos: 3, music: true, video: true, createdAgo: "2 minutes" });
    expect(await step(db)).toBeNull();
    expect(await one(db, `select status, claimed_at from name_reels where id = $1`, [done])).toEqual({ status: "ready", claimed_at: null });
    const done2 = await reel(db, { voice: true, photos: 3, music: true, video: true, createdAgo: "2 minutes" });
    const next = await reel(db);
    expect(await step(db)).toMatchObject({ step: "voice", reel: { id: next } });
    expect(await one(db, `select status from name_reels where id = $1`, [done2])).toEqual({ status: "ready" });
  });

  it("a reel with no slides goes straight to music", async () => {
    const db = await db026();
    await db.query(`insert into name_reels (gender, style, title, follow_line) values ('boy', 'single', 't', 'f')`);
    expect(await step(db)).toMatchObject({ step: "music", slides: [] });
  });
});

describe("the voice sample step", () => {
  const setVoice = (db: PGlite, v: string | null, sampleVoice: string | null = null, claimedAgo: string | null = null) =>
    db.query(`update settings set elevenlabs_voice_id = $1, voice_sample_voice_id = $2,
      voice_sample_claimed_at = case when $3::text is null then null else now() - $3::interval end where id = 1`, [v, sampleVoice, claimedAgo]);

  it("is handed out once when the chosen voice differs from the sample's, then not again within 5 minutes", async () => {
    const db = await db026();
    await reel(db); // the sample comes before reel steps
    await setVoice(db, "EXAVITQu4vr4xnSDxMaL");
    expect(await step(db)).toEqual({ step: "sample", voice_id: "EXAVITQu4vr4xnSDxMaL" });
    expect(await one(db, `select voice_sample_claimed_at is not null as c from settings where id = 1`)).toEqual({ c: true });
    expect(await step(db)).toMatchObject({ step: "voice" });
    expect(await claim(db)).toBeNull();
    await setVoice(db, "EXAVITQu4vr4xnSDxMaL", null, "6 minutes");
    expect(await claim(db)).toMatchObject({ kind: "reel", job: { step: "sample", voice_id: "EXAVITQu4vr4xnSDxMaL" } });
  });

  it("a sample the PC could not make (its voice + an error) is not handed out again until Try again or another voice", async () => {
    const db = await db026();
    // the worker's failure save
    await db.query(`update settings set elevenlabs_voice_id = 'EXAVITQu4vr4xnSDxMaL', voice_sample_voice_id = 'EXAVITQu4vr4xnSDxMaL',
      voice_sample_path = null, voice_sample_error = 'ElevenLabs: voice not found.', voice_sample_claimed_at = null where id = 1`);
    expect(await step(db)).toBeNull();
    // Try again (the website): the mark is cleared, so the PC makes it again
    await db.query(`update settings set voice_sample_voice_id = null, voice_sample_error = null, voice_sample_claimed_at = null where id = 1`);
    expect(await step(db)).toEqual({ step: "sample", voice_id: "EXAVITQu4vr4xnSDxMaL" });
    // another voice is asked for at once too
    await db.query(`update settings set voice_sample_voice_id = 'EXAVITQu4vr4xnSDxMaL', voice_sample_error = 'x', voice_sample_claimed_at = null,
      elevenlabs_voice_id = '21m00Tcm4TlvDq8ikWAM' where id = 1`);
    expect(await step(db)).toEqual({ step: "sample", voice_id: "21m00Tcm4TlvDq8ikWAM" });
  });

  it("is skipped when no voice is set or the sample is already made with it", async () => {
    const db = await db026();
    expect(await step(db)).toBeNull();
    await setVoice(db, null, "EXAVITQu4vr4xnSDxMaL");
    expect(await step(db)).toBeNull();
    await setVoice(db, "EXAVITQu4vr4xnSDxMaL", "EXAVITQu4vr4xnSDxMaL");
    expect(await step(db)).toBeNull();
    await setVoice(db, "21m00Tcm4TlvDq8ikWAM", "EXAVITQu4vr4xnSDxMaL");
    expect(await step(db)).toMatchObject({ step: "sample", voice_id: "21m00Tcm4TlvDq8ikWAM" });
  });
});

describe("requeue_stuck_name_reels", () => {
  const requeue = async (db: PGlite) => (await one<{ n: number }>(db, `select public.requeue_stuck_name_reels() n`)).n;

  it("clears a claim older than 10 minutes and leaves a fresh one", async () => {
    const db = await db026();
    const stale = await reel(db, { claimedAgo: "11 minutes", attempts: 1 });
    const fresh = await reel(db, { claimedAgo: "9 minutes", attempts: 1 });
    expect(await requeue(db)).toBe(1);
    expect(await one(db, `select claimed_at, status, attempts, error from name_reels where id = $1`, [stale])).toEqual({ claimed_at: null, status: "making", attempts: 1, error: null });
    expect((await one<{ claimed_at: string | null }>(db, `select claimed_at from name_reels where id = $1`, [fresh])).claimed_at).not.toBeNull();
  });

  it("after the third stale attempt the reel needs attention, with the message (an error already there is kept)", async () => {
    const db = await db026();
    const a = await reel(db, { claimedAgo: "11 minutes", attempts: 3 });
    const b = await reel(db, { claimedAgo: "11 minutes", attempts: 3, error: "ElevenLabs: out of credits." });
    expect(await requeue(db)).toBe(2);
    expect(await one(db, `select status, claimed_at, error from name_reels where id = $1`, [a])).toEqual({ status: "attention", claimed_at: null, error: "Gave up after 3 tries. Press Try again." });
    expect(await one(db, `select status, error from name_reels where id = $1`, [b])).toEqual({ status: "attention", error: "ElevenLabs: out of credits." });
    expect(await claim(db)).toBeNull();
  });

  it("claim_next_job runs it only with p_requeue", async () => {
    const db = await db026();
    const id = await reel(db, { claimedAgo: "11 minutes", attempts: 1 });
    expect(await claim(db, true, false)).toBeNull();
    expect(await claim(db, true, true)).toMatchObject({ kind: "reel", job: { step: "voice", reel: { id, attempts: 2 } } });
  });

  it("a stuck reel is tried again until the third claim, then given up on", async () => {
    const db = await db026();
    const id = await reel(db);
    for (let i = 1; i <= 3; i++) {
      expect(await claim(db)).toMatchObject({ job: { reel: { id, attempts: i } } });
      await db.query(`update name_reels set claimed_at = now() - interval '11 minutes' where id = $1`, [id]);
    }
    expect(await claim(db)).toBeNull(); // the requeue inside this poll gave up on it
    expect(await one(db, `select status, attempts, claimed_at, error from name_reels where id = $1`, [id]))
      .toEqual({ status: "attention", attempts: 3, claimed_at: null, error: "Gave up after 3 tries. Press Try again." });
  });
});

// ------------------------------------------------------------------ the Supabase-only block
describe("026 on the live project with Supabase's storage, realtime and roles", () => {
  it("turns on RLS with owner_all, the realtime tables, the bucket and its two policies, and service_role-only functions; safe to run twice", async () => {
    const db = await supabaseLiveDb();
    await db.exec(m026raw);
    await db.exec(m026raw);
    expect(await rows(db, `select relname, relrowsecurity, relreplident from pg_class where relname = any($1) order by 1`, [NEW_TABLES]))
      .toEqual([{ relname: "name_reel_slides", relrowsecurity: true, relreplident: "f" }, { relname: "name_reels", relrowsecurity: true, relreplident: "f" }]);
    expect(await rows(db, `select tablename, policyname, cmd, roles::text from pg_policies where schemaname = 'public' and tablename = any($1) order by 1`, [NEW_TABLES]))
      .toEqual([{ tablename: "name_reel_slides", policyname: "owner_all", cmd: "ALL", roles: "{authenticated}" },
        { tablename: "name_reels", policyname: "owner_all", cmd: "ALL", roles: "{authenticated}" }]);
    expect((await rows<{ tablename: string }>(db, `select tablename from pg_publication_tables where pubname = 'supabase_realtime' order by 1`)).map((r) => r.tablename))
      .toEqual(["cards", "name_reel_slides", "name_reels", "names", "posts", "themes", "worker_status"]);
    expect(await rows(db, `select id, public from storage.buckets order by 1`)).toEqual([{ id: "cards", public: false }, { id: "name-reels", public: false }, { id: "reels", public: false }]);
    expect(await rows(db, `select policyname, cmd, roles::text, qual from pg_policies where schemaname = 'storage' order by 1`)).toEqual([
      { policyname: "cards_delete", cmd: "DELETE", roles: "{authenticated}", qual: "(bucket_id = 'cards'::text)" },
      { policyname: "cards_read", cmd: "SELECT", roles: "{authenticated}", qual: "(bucket_id = 'cards'::text)" },
      { policyname: "name_reels_delete", cmd: "DELETE", roles: "{authenticated}", qual: "(bucket_id = 'name-reels'::text)" },
      { policyname: "name_reels_read", cmd: "SELECT", roles: "{authenticated}", qual: "(bucket_id = 'name-reels'::text)" },
    ]);
    const can = async (fn: string, role: string) => (await one<{ ok: boolean }>(db, `select has_function_privilege($1, $2, 'execute') ok`, [role, fn])).ok;
    for (const fn of [SIG, "public.claim_next_name_reel_step(boolean)", "public.requeue_stuck_name_reels()"]) {
      expect(await can(fn, "service_role")).toBe(true);
      expect(await can(fn, "authenticated")).toBe(false);
      expect(await can(fn, "anon")).toBe(false);
    }
    const tableCan = async (priv: string, role: string) => (await one<{ ok: boolean }>(db, `select has_table_privilege($1, 'public.name_reels', $2) ok`, [role, priv])).ok;
    expect(await tableCan("select", "authenticated")).toBe(true);
    expect(await tableCan("update", "service_role")).toBe(true);
    expect(await tableCan("select", "anon")).toBe(false);
  });
});

// ------------------------------------------------------------------ 025 run again after 026
describe("025 run again after 026", () => {
  it("keeps every name_* object and names.name_reel_id; claim_next_job loses the reel branch; 026 brings it back", async () => {
    const db = await db026();
    const id = await reel(db);
    const nm = (await one<{ id: string }>(db, `insert into names (name, meaning, gender, style, name_reel_id) values ('Zed', 'm', 'boy', 'single', $1) returning id`, [id])).id;
    await db.exec(m025);
    expect(await rows(db, `select to_regclass('public.name_reels') a, to_regclass('public.name_reel_slides') b`)).toEqual([{ a: "name_reels", b: "name_reel_slides" }]);
    expect(await one(db, `select count(*)::int n from name_reel_slides`)).toEqual({ n: 3 });
    expect(await one(db, `select name_reel_id from names where id = $1`, [nm])).toEqual({ name_reel_id: id });
    expect((await rows<{ proname: string }>(db, `select proname from pg_proc where proname in ('claim_next_name_reel_step', 'requeue_stuck_name_reels') order by 1`)).map((r) => r.proname))
      .toEqual(["claim_next_name_reel_step", "requeue_stuck_name_reels"]);
    expect(await rows(db, `select column_name from information_schema.columns where table_name = 'settings' and column_name like '%voice%' order by 1`))
      .toEqual([{ column_name: "elevenlabs_voice_id" }, { column_name: "voice_sample_claimed_at" }, { column_name: "voice_sample_error" },
        { column_name: "voice_sample_path" }, { column_name: "voice_sample_voice_id" }]);
    expect(await one(db, `select prosrc !~ 'name_reel' as card_only from pg_proc where oid = '${SIG}'::regprocedure`)).toEqual({ card_only: true });
    expect(await claim(db)).toBeNull(); // the waiting reel is not handed out
    await db.exec(m026);
    expect(await claim(db)).toMatchObject({ kind: "reel", job: { step: "voice", reel: { id } } });
  });

  it("the Supabase blocks of 025 leave the name-reels bucket, policies and realtime tables alone", async () => {
    const db = await supabaseLiveDb();
    await db.exec(m026raw);
    await db.exec(m025raw);
    expect((await rows<{ tablename: string }>(db, `select tablename from pg_publication_tables where pubname = 'supabase_realtime' order by 1`)).map((r) => r.tablename))
      .toEqual(["cards", "name_reel_slides", "name_reels", "names", "posts", "themes", "worker_status"]);
    expect((await rows<{ policyname: string }>(db, `select policyname from pg_policies where schemaname = 'storage' order by 1`)).map((r) => r.policyname))
      .toEqual(["cards_delete", "cards_read", "name_reels_delete", "name_reels_read"]);
    expect((await rows<{ id: string }>(db, `select id from storage.buckets order by 1`)).map((r) => r.id)).toEqual(["cards", "name-reels", "reels"]);
    await db.exec(m026raw);
    expect(await one(db, `select prosrc ~ 'claim_next_name_reel_step' as reel_branch from pg_proc where oid = '${SIG}'::regprocedure`)).toEqual({ reel_branch: true });
  });
});

// ------------------------------------------------------------------ schema.sql
describe("fresh schema.sql matches the live database + 025 + 026 (+ 027)", () => {
  it("has the same tables, columns, constraints, indexes, triggers, functions and types", async () => {
    const live = await db026();
    await live.exec(stripSupabase(m027raw));
    const want = await shape(live);
    expect(want.functions.map((f) => f.proname)).toEqual(expect.arrayContaining(["claim_next_job", "claim_next_name_reel_step", "requeue_stuck_name_reels"]));
    expect(await shape(await freshDb())).toEqual(want);
  });

  it("has the same policies, realtime tables, RLS, grants and buckets (with Supabase's blocks)", async () => {
    const live = await supabaseLiveDb();
    await live.exec(m026raw);
    await live.exec(m027raw);
    const fresh = await supabaseFreshDb();
    expect(await supabaseShape(fresh)).toEqual(await supabaseShape(live));
    expect(await rows(fresh, `select id from storage.buckets order by 1`)).toEqual([{ id: "cards" }, { id: "name-reels" }]);
  });

  it("lists 026 in its header", () => {
    expect(read("supabase", "schema.sql").split("\n").slice(0, 4).join("\n")).toMatch(/025_remove_reels\.sql, 026_name_reels\.sql then 027/);
  });
});
