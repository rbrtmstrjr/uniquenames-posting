import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { freshDb, one } from "../helpers/pglite";

// 025 removes Reels: claim_next_job is redefined first (cards + the Autopilot flag, same (bool, bool, bool) signature
// that worker 2.11.0 calls with named arguments), then the reel functions, the reel settings columns, the realtime
// publication entries, the four reel tables and the reels storage policies go. The bucket row and its files stay (the
// owner deletes the bucket in the Supabase dashboard). schema.sql gives a fresh project the same database.
const stripSupabase = (sql: string) => sql.replace(/-- @supabase-only begin[\s\S]*?-- @supabase-only end/g, "");
const read = (...p: string[]) => readFileSync(join(process.cwd(), ...p), "utf8");
const v1raw = read("tests", "sql", "fixtures", "schema-v1.sql");
const NAMES = [
  "002_v2.sql", "003_post_fonts.sql", "004_subject_age.sql", "005_reels.sql", "006_reel_voices.sql", "007_reel_themes.sql",
  "008_reel_playbook.sql", "009_captions.sql", "010_cta_card.sql", "011_az_series.sql", "012_two_styles.sql", "013_letter_posts.sql",
  "014_reel_formats.sql", "015_name_nest.sql", "016_swap_card_name.sql", "017_initials_posts.sql", "018_names_pdf.sql", "019_shop.sql",
  "020_one_claim.sql", "021_facebook_posting.sql", "022_autopilot.sql", "023_front_card.sql", "024_us_names_shop.sql",
];
const RAW = NAMES.map((m) => read("supabase", "migrations", m));
const m025raw = read("supabase", "migrations", "025_remove_reels.sql");
const m025 = stripSupabase(m025raw);
const m026raw = read("supabase", "migrations", "026_name_reels.sql");
const m026 = stripSupabase(m026raw);
const m027raw = read("supabase", "migrations", "027_reel_name_count.sql");
const SIG = "public.claim_next_job(boolean, boolean, boolean)";
const REEL_TABLES = ["reel_scenes", "reels", "reel_themes", "reel_voices"];
const REEL_FUNCTIONS = ["reel_next_step", "claim_next_reel_step", "claim_next_voice_sample", "claim_next_theme_preview", "requeue_stuck_reels"];

// What the live project has around the public schema: the API roles, Storage's tables and the Realtime publication.
// With them the files run unstripped, Supabase-only blocks included, as in the Supabase SQL editor.
const SUPABASE = `
  create role anon; create role authenticated; create role service_role;
  create schema storage;
  create table storage.buckets (id text primary key, name text not null, public boolean not null default false);
  create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text references storage.buckets (id), name text not null);
  alter table storage.objects enable row level security;
  create publication supabase_realtime;`;

/** The live database: the v1 snapshot + 002..024 (plain PGlite: no Supabase-only blocks). */
async function liveDb(upTo = NAMES.length) {
  const db = new PGlite();
  for (const sql of [v1raw, ...RAW.slice(0, upTo)]) await db.exec(stripSupabase(sql));
  return db;
}
/** The live project as Supabase has it: the same chain with every Supabase-only block (policies, grants, storage, realtime). */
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
type Job = { kind: string; job?: { job: string; card: { id: string; status: string; attempts: number } }; autopilot: boolean } | null;
/** The worker's call (2.11.0, through PostgREST): all three arguments by name; p_music is no longer used. */
const claim = async (db: PGlite, comfy = true, o: { music?: boolean | null; requeue?: boolean } = {}) =>
  (await one<{ r: Job }>(db, `select public.claim_next_job(p_comfy_ok => $1, p_music => $2, p_requeue => $3) r`,
    [comfy, o.music === undefined ? true : o.music, o.requeue ?? true])).r;

let n = 0;
const uid = () => `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`;
async function theme(db: PGlite) {
  return (await one<{ id: string }>(db, `insert into themes (title, gender, backdrop, outfit, props, lighting, palette) values ($1,'boy','b','o','p','l','c') returning id`, [`T ${uid()}`])).id;
}
async function card(db: PGlite, o: { status?: string; claimedAgo?: string | null; attempts?: number; queuedAgo?: string } = {}) {
  const id = uid();
  await db.query(`insert into cards (id, theme_id, kind, name, meaning, shot, prompt, seed, status, claimed_at, attempts, queued_at)
    values ($1, $2, 'preview', 'P', 'm', 's', 'p', 1, $3, now() - $4::interval, $5, now() - $6::interval)`,
  [id, await theme(db), o.status ?? "queued", o.claimedAgo ?? null, o.attempts ?? 0, o.queuedAgo ?? "0 seconds"]);
  return id;
}
/** The owner's data before 025: 8 finished reels with scenes, reel settings in use, and the rest of the app's data. */
async function seedLive(db: PGlite) {
  await db.query(`update settings set caption_template = 'My own caption {gender}', reel_voice_id = 'kore', reel_theme_id = 'redthread',
    reel_music = false, reel_labels = false where id = 1`);
  for (let i = 0; i < 8; i++) {
    const r = uid();
    await db.query(`insert into reels (id, title, doll_cast, status, voice_id, theme_id, preview_path, caption, format)
      values ($1, $2, '{}', 'ready', 'kore', 'redthread', $3, 'c', 'say_this')`, [r, `Reel ${i}`, `${r}/preview-v1.mp4`]);
    for (let p = 1; p <= 3; p++) {
      await db.query(`insert into reel_scenes (id, reel_id, position, narration, image_prompt, seed, status, motion, thread)
        values ($1, $2, $3, 'n', 'p', $4, 'done', 'hold', 'plain')`, [uid(), r, p, p]);
    }
  }
  await db.query(`update reel_voices set sample_status = 'ready', sample_path = 'voices/kore/sample-v1.wav' where id = 'kore'`);
  const t = await theme(db);
  const post = (await one<{ id: string }>(db, `insert into posts (post_date, gender, style, theme_id, caption, status) values ('2026-12-06','boy','single',$1,'c','ready') returning id`, [t])).id;
  await db.query(`insert into names (name, meaning, gender, style, status, post_id) values ('Arlo', 'strong', 'boy', 'single', 'used', $1)`, [post]);
  await db.query(`insert into cards (post_id, theme_id, kind, position, name, meaning, shot, prompt, seed, status, card_path)
    values ($1, $2, 'post', 1, 'Arlo', 'strong', 's', 'p', 1, 'done', 'cards/x/v1.jpg')`, [post, t]);
  await db.query(`insert into autopilot_runs (days, first_day, status) values (3, '2026-12-06', 'done')`);
}
const appData = async (db: PGlite) => ({
  settings: await one(db, `select caption_template, min_images, max_images, cover_enabled, cta_enabled, card_layout, shop_enabled from settings where id = 1`),
  posts: await rows(db, `select post_date::text, gender, style, status from posts order by id`),
  names: await rows(db, `select name, status from names order by name`),
  cards: await rows(db, `select kind, name, status, card_path from cards order by id`),
  runs: await rows(db, `select days, status from autopilot_runs order by id`),
});

/** Every object 025 removes that a database could still hold, by its exact name (026 adds name_reels, name_reel_slides, ... which stay). */
const OLD_TABLE_RE = "^(reels|reel_scenes|reel_themes|reel_voices)";
const OLD_SETTINGS_COLUMNS = ["reel_max_images", "reel_voice_path", "reel_voice_id", "reel_speed", "reel_music", "reel_music_volume", "reel_theme_id", "reel_labels"];
const OLD_FUNCTION_RE = "reel_next_step|claim_next_reel_step|claim_next_voice_sample|claim_next_theme_preview|requeue_stuck_reels";
async function reelLeftovers(db: PGlite) {
  return {
    relations: await rows(db, `select relname, relkind from pg_class where relnamespace = 'public'::regnamespace and relname ~ '${OLD_TABLE_RE}' order by 1`),
    types: await rows(db, `select typname from pg_type where typnamespace = 'public'::regnamespace and typname ~ '${OLD_TABLE_RE}' order by 1`),
    columns: await rows(db, `select table_name, column_name from information_schema.columns where table_schema = 'public'
      and (table_name ~ '${OLD_TABLE_RE}' or column_name = any($1)) order by 1, 2`, [OLD_SETTINGS_COLUMNS]),
    constraints: await rows(db, `select conname from pg_constraint where connamespace = 'public'::regnamespace
      and (conname ~ '${OLD_TABLE_RE}' or conname like 'settings\_reel\_%')
      and conname <> 'settings_reel_name_count_check' order by 1`), // 027's names-per-reel check is new, not a leftover
    functions: await rows(db, `select p.oid::regprocedure::text f from pg_proc p where p.pronamespace = 'public'::regnamespace
      and (p.proname ~ '^(${OLD_FUNCTION_RE})$' or p.prosrc ~ '(${OLD_FUNCTION_RE})') order by 1`),
    triggers: await rows(db, `select tgname from pg_trigger where not tgisinternal and tgrelid::regclass::text ~ '${OLD_TABLE_RE}'`),
  };
}
const NO_LEFTOVERS = { relations: [], types: [], columns: [], constraints: [], functions: [], triggers: [] };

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
/** The Supabase-only part: RLS policies (public and storage), the realtime publication, RLS / replica identity and grants. */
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
/** claim_next_job's outside: what PostgREST and the worker see. */
const claimSignature = (db: PGlite) => one(db, `select p.oid::regprocedure::text sig, pg_get_function_arguments(p.oid) args,
  pg_get_function_result(p.oid) result, p.prosecdef, p.provolatile, l.lanname from pg_proc p join pg_language l on l.oid = p.prolang
  where p.oid = '${SIG}'::regprocedure`);

// ------------------------------------------------------------------ the migration on the live database
describe("025_remove_reels.sql on the live database (v1 + 002..024)", () => {
  it("removes every reel table, column, constraint, function and trigger; safe to run twice; the rest of the data stays", async () => {
    const db = await liveDb();
    await seedLive(db);
    expect((await reelLeftovers(db)).relations.length).toBeGreaterThan(0); // the reels are really there before 025
    const before = await appData(db);
    const signature = await claimSignature(db);
    await db.exec(m025);
    await db.exec(m025);
    expect(await reelLeftovers(db)).toEqual(NO_LEFTOVERS);
    for (const t of REEL_TABLES) expect(await one(db, `select to_regclass($1) r`, [`public.${t}`])).toEqual({ r: null });
    expect(await rows(db, `select proname from pg_proc where proname = any($1)`, [REEL_FUNCTIONS])).toEqual([]);
    expect(await appData(db)).toEqual(before);
    expect(await claimSignature(db)).toEqual(signature); // same name, argument names, types, result, security and language
    expect(signature).toEqual({ sig: "claim_next_job(boolean,boolean,boolean)", args: "p_comfy_ok boolean, p_music boolean, p_requeue boolean",
      result: "jsonb", prosecdef: false, provolatile: "v", lanname: "plpgsql" });
  });

  it("stops with a clear message on a database without 022 (claim_next_job needs autopilot_runs)", async () => {
    const db = await liveDb(NAMES.indexOf("021_facebook_posting.sql") + 1);
    await expect(db.exec(m025)).rejects.toThrow(/025_remove_reels\.sql needs 022_autopilot\.sql first/);
    expect(await one(db, `select to_regclass('public.reels') r`)).toEqual({ r: "reels" }); // nothing was dropped
  });

  it("is also safe on a fresh schema.sql project (changes nothing)", async () => {
    const db = await freshDb();
    const before = await shape(db);
    await db.exec(m025); // 025 puts the card-only claim_next_job back; 026 restores the reel branch (and changes nothing else)
    await db.exec(m025);
    await db.exec(m026);
    expect(await shape(db)).toEqual(before);
  });
});

// ------------------------------------------------------------------ claim_next_job after 025
describe("claim_next_job after 025: cards and the Autopilot flag", () => {
  it("hands out a queued card, restamps first, with the flag; null when there is nothing", async () => {
    const db = await liveDb();
    await db.exec(m025);
    expect(await claim(db)).toBeNull();
    const queued = await card(db, { queuedAgo: "1 minute" });
    const restamp = await card(db, { status: "restamp" });
    const a = await claim(db);
    expect(a).toMatchObject({ kind: "card", job: { job: "restamp", card: { id: restamp } }, autopilot: false });
    expect(Object.keys(a!).sort()).toEqual(["autopilot", "job", "kind"]);
    expect(await claim(db)).toMatchObject({ kind: "card", job: { job: "generate", card: { id: queued, status: "generating", attempts: 1 } }, autopilot: false });
    expect(await claim(db)).toBeNull();
  });

  it("with ComfyUI closed: restamps only; the queued card waits", async () => {
    const db = await liveDb();
    await db.exec(m025);
    const queued = await card(db);
    await card(db, { status: "restamp" });
    expect(await claim(db, false)).toMatchObject({ kind: "card", job: { job: "restamp" } });
    expect(await claim(db, false)).toBeNull();
    expect(await one(db, `select status, claimed_at from cards where id = $1`, [queued])).toEqual({ status: "queued", claimed_at: null });
    expect(await claim(db, true)).toMatchObject({ kind: "card", job: { job: "generate", card: { id: queued } } });
  });

  it("answers {kind: 'none', autopilot: true} while a run is running or waiting, and says so with a card too", async () => {
    const db = await liveDb();
    await db.exec(m025);
    await db.exec(`insert into autopilot_runs (days, first_day) values (3, '2026-12-06')`);
    expect(await claim(db)).toEqual({ kind: "none", autopilot: true });
    await card(db);
    expect(await claim(db)).toMatchObject({ kind: "card", autopilot: true });
    await db.exec(`update autopilot_runs set status = 'waiting'`);
    expect(await claim(db)).toEqual({ kind: "none", autopilot: true });
    await db.exec(`update autopilot_runs set status = 'paused'`);
    expect(await claim(db)).toBeNull();
  });

  it("p_requeue releases stuck card claims first; p_music no longer matters", async () => {
    const db = await liveDb();
    await db.exec(m025);
    const stuck = await card(db, { status: "generating", claimedAgo: "6 minutes", attempts: 1 });
    expect(await claim(db, true, { requeue: false })).toBeNull();
    expect(await claim(db, true, { requeue: true, music: false })).toMatchObject({ kind: "card", job: { card: { id: stuck, attempts: 2 } } });
    await db.query(`update cards set status = 'done', claimed_at = null`);
    for (const music of [true, false, null]) expect(await claim(db, true, { music })).toBeNull();
  });

  it("an older worker's positional call still works", async () => {
    const db = await liveDb();
    await db.exec(m025);
    await card(db);
    expect((await one<{ r: Job }>(db, `select claim_next_job(true, true, false) r`)).r).toMatchObject({ kind: "card" });
  });
});

// ------------------------------------------------------------------ the Supabase-only block
describe("025 on the live project with Supabase's storage, realtime and roles", () => {
  it("drops the reels storage policies and realtime entries, keeps the bucket row and its files and claim_next_job's grants; safe to run twice", async () => {
    const db = await supabaseLiveDb();
    await seedLive(db);
    await db.query(`insert into storage.objects (bucket_id, name) values ('reels', 'r1/preview-v1.mp4'), ('reels', 'voices/kore/ref.wav'), ('cards', 'cards/x/v1.jpg')`);
    const can = async (role: string) => (await one<{ ok: boolean }>(db, `select has_function_privilege($1, '${SIG}', 'execute') ok`, [role])).ok;
    const reelPolicies = () => rows(db, `select policyname from pg_policies where policyname ~* 'reel' or tablename ~* 'reel' order by 1`);
    const realtime = () => rows<{ tablename: string }>(db, `select tablename from pg_publication_tables where pubname = 'supabase_realtime' order by 1`);
    expect(await reelPolicies()).not.toEqual([]);
    expect((await realtime()).map((r) => r.tablename)).toEqual(expect.arrayContaining(REEL_TABLES));

    await db.exec(m025raw);
    await db.exec(m025raw);
    expect(await reelLeftovers(db)).toEqual(NO_LEFTOVERS);
    expect(await reelPolicies()).toEqual([]);
    expect(await rows(db, `select policyname from pg_policies where schemaname = 'storage' order by 1`))
      .toEqual([{ policyname: "cards_delete" }, { policyname: "cards_read" }]);
    expect((await realtime()).map((r) => r.tablename)).toEqual(["cards", "names", "posts", "themes", "worker_status"]);
    // Supabase does not allow deleting storage files from SQL: the owner empties and deletes the bucket in the dashboard
    expect(await rows(db, `select id from storage.buckets order by 1`)).toEqual([{ id: "cards" }, { id: "reels" }]);
    expect(await one(db, `select count(*)::int n from storage.objects where bucket_id = 'reels'`)).toEqual({ n: 2 });
    expect(await can("service_role")).toBe(true);
    expect(await can("authenticated")).toBe(false);
    expect(await can("anon")).toBe(false);
  });

  it("repairs claim_next_job if 022 is run again by mistake (never re-run 020 or 022 after 025)", async () => {
    const db = await liveDb();
    await db.exec(m025);
    // 020's guard stops it before it changes anything
    await expect(db.exec(stripSupabase(RAW[NAMES.indexOf("020_one_claim.sql")]))).rejects.toThrow(/020_one_claim\.sql needs/);
    expect(await claim(db)).toBeNull();
    // 022 silently brings back the reel-calling claim_next_job: every idle poll fails ...
    await db.exec(stripSupabase(RAW[NAMES.indexOf("022_autopilot.sql")]));
    await expect(claim(db)).rejects.toThrow(/requeue_stuck_reels|claim_next_reel_step/);
    // ... until 025 runs again
    await db.exec(m025);
    expect(await claim(db)).toBeNull();
  });
});

// ------------------------------------------------------------------ schema.sql
describe("fresh schema.sql matches the live database + 025", () => {
  it("has the same tables, columns, constraints, indexes, triggers, functions and types", async () => {
    const live = await liveDb();
    await live.exec(m025);
    await live.exec(m026);
    await live.exec(stripSupabase(m027raw));
    const want = await shape(live);
    expect(want.functions.map((f) => f.proname)).toContain("claim_next_job");
    expect(await reelLeftovers(await freshDb())).toEqual(NO_LEFTOVERS);
    expect(await shape(await freshDb())).toEqual(want);
  });

  it("has the same policies, realtime tables, RLS and grants (with Supabase's blocks); a fresh project gets the name-reels bucket, not the old reels one", async () => {
    const live = await supabaseLiveDb();
    await live.exec(m025raw);
    await live.exec(m026raw);
    await live.exec(m027raw);
    const fresh = await supabaseFreshDb();
    expect(await supabaseShape(fresh)).toEqual(await supabaseShape(live));
    expect(await rows(fresh, `select id from storage.buckets order by 1`)).toEqual([{ id: "cards" }, { id: "name-reels" }]);
  });

  it("lists 025 in its header", () => {
    expect(read("supabase", "schema.sql").split("\n").slice(0, 4).join("\n")).toMatch(/025_remove_reels\.sql, 026_name_reels\.sql then 027_reel_name_count\.sql/);
  });
});
