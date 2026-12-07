import { beforeEach, describe, expect, it, vi } from "vitest";
import type { NameReelRow, NameReelSlideRow, ThemeRow } from "@/lib/db/types";
import { fakeSupabase, isUpdate, op, type Query, type Respond } from "./helpers/fake-supabase";
import { VERTICAL } from "@/lib/name-reels/plan";

let respond: Respond = () => undefined;
let fake = fakeSupabase((q) => respond(q));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => fake.client, getOwner: async () => ({ id: "owner" }) }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
const { pickNames, aiCaption, lock } = vi.hoisted(() => ({ pickNames: vi.fn(), aiCaption: vi.fn(), lock: vi.fn() }));
vi.mock("@/lib/autopilot/names-step", () => ({ pickNames }));
vi.mock("@/lib/ai/caption", async (orig) => ({ ...(await orig<typeof import("@/lib/ai/caption")>()), aiCaption }));
vi.mock("@/lib/actions/generate-guard", () => ({ generateLockReason: lock }));
const { revalidatePath } = await import("next/cache");
const A = await import("@/lib/actions/name-reels");

const ID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const REQ = ID(1), THEME = ID(2), REEL = ID(3), SLIDE = ID(4);
const VOICE = "AbCdEf1234567890";
const theme: ThemeRow = {
  id: THEME, title: "Boho Pampas", gender: "girl", backdrop: "smooth seamless chocolate brown studio backdrop with a soft darker vignette",
  outfit: "a tiny cream knitted romper", props: "wicker basket, pampas grass, felt bunny", lighting: "soft warm light", palette: "brown and cream",
  status: "available", sort_order: 1, used_on: null, preview_card_id: null, created_at: "", updated_at: "",
};
const NAMES = Array.from({ length: 30 }, (_, i) => ({ id: ID(100 + i), name: `Sia${i}`, meaning: `meaning ${i}` }));
/** The names a reel of n takes (pickNames answers the first n). */
const first = (n: number) => NAMES.slice(0, n);
const reel = (o: Partial<NameReelRow> = {}): NameReelRow => ({
  id: REEL, created_at: "", updated_at: "", gender: "girl", style: "single", letter: null, name_theme: null, title: "Unique baby girl names", follow_line: "Follow us.",
  theme_id: THEME, subject_age: "random", voice_id: VOICE, status: "ready", version: 3, claimed_at: null, attempts: 0, error: null, music_path: "music/x.flac", music_seed: 1,
  video_path: "video/x.mp4", video_seconds: 40, pc_path: null, caption: "Old caption. #a", caption_style: "story", hashtag_set: "#a", fb_video_id: null, fb_permalink: null,
  fb_state: null, fb_scheduled_for: null, fb_attempt_at: null, fb_error: null, files_removed_at: null, ...o,
});
const slide = (o: Partial<NameReelSlideRow> = {}): NameReelSlideRow => ({
  id: SLIDE, reel_id: REEL, position: 2, kind: "name", name_id: NAMES[0].id, name: "Saoirse", meaning: "freedom", say_as: null, spoken: "Saoirse.",
  prompt: `p ${VERTICAL}`, seed: 77, shot: "s", version: 5, photo_path: "photos/a.jpg", voice_path: "voice/a.mp3", voice_seconds: 2, voice_key: "k", updated_at: "", ...o,
});

type World = { exists?: boolean; voice?: string | null;
  /** settings.reel_name_count (default 15; null = Random); no027 = the column is not there yet. */ count?: number | null; no027?: boolean;
  reelRow?: NameReelRow | null; slideRow?: NameReelSlideRow | null; taken?: number; slidesError?: boolean; slideUpdateRows?: number; reelUpdateRows?: number; reelUpdateSeq?: number[]; files?: Record<string, string[]>;
  /** The reel's slides as a list read answers (id, version, voice_path). */ slideList?: Pick<NameReelSlideRow, "id" | "version" | "voice_path">[];
  /** Answers each slide update in turn (default: 1 row). */ slideUpdateSeq?: number[] };
let w: World = {};
const rows = (n: number) => Array.from({ length: n }, (_, i) => ({ id: ID(900 + i) }));
function world(x: World = {}) {
  w = x;
  fake = fakeSupabase((q) => respond(q));
  respond = (q: Query) => {
    if (q.table === "settings") {
      return { data: { id: 1, caption_template: "t {gender}", caption_ai: false, elevenlabs_voice_id: "voice" in w ? w.voice : VOICE,
        ...(w.no027 ? {} : { reel_name_count: "count" in w ? w.count : 15 }) } };
    }
    if (q.table === "themes") return { data: [theme] };
    if (q.table === "names" && isUpdate(q)) {
      const patch = op(q, "update")![1] as { name_reel_id: string | null };
      return { data: patch.name_reel_id ? rows(w.taken ?? (op(q, "in") ? (op(q, "in")![2] as unknown[]).length : 1)) : rows(1) };
    }
    if (q.table === "names") return { data: op(q, "maybeSingle") ? NAMES[5] : NAMES };
    if (q.table === "name_reels" && op(q, "insert")) return {};
    if (q.table === "name_reels" && isUpdate(q)) return { data: rows(w.reelUpdateSeq ? (w.reelUpdateSeq.shift() ?? 1) : (w.reelUpdateRows ?? 1)) };
    if (q.table === "name_reels" && op(q, "limit")) return { data: [] };
    if (q.table === "name_reels" && op(q, "maybeSingle") && op(q, "select")![1] === "id") return { data: w.exists ? { id: REQ } : null };
    if (q.table === "name_reels" && op(q, "maybeSingle")) return { data: "reelRow" in w ? w.reelRow : reel() };
    if (q.table === "name_reel_slides" && op(q, "insert")) return w.slidesError ? { error: { message: "boom" } } : {};
    if (q.table === "name_reel_slides" && isUpdate(q)) return { data: rows(w.slideUpdateSeq ? (w.slideUpdateSeq.shift() ?? 1) : (w.slideUpdateRows ?? 1)) };
    if (q.table === "name_reel_slides" && op(q, "maybeSingle")) return { data: "slideRow" in w ? w.slideRow : slide() };
    if (q.table === "name_reel_slides" && w.slideList) return { data: w.slideList };
    if (q.table === "name_reel_slides") return { data: first(15).map((n, i) => ({ name: n.name, meaning: n.meaning, position: i + 1, kind: "name" })) };
    if (q.table.startsWith("storage:")) return { data: (w.files?.[String(q.ops[0][1])] ?? []).map((name) => ({ name })) };
    return undefined;
  };
}
const inserts = (table: string) => fake.queries.filter((q) => q.table === table && op(q, "insert")).map((q) => op(q, "insert")![1]);
const updates = (table: string) => fake.queries.filter((q) => q.table === table && isUpdate(q));
const patchOf = (q: Query) => op(q, "update")![1] as Record<string, unknown>;
const noStatusWrites = () => { for (const q of fake.queries.filter((x) => x.table === "names" && isUpdate(x))) expect(Object.keys(patchOf(q))).toEqual(["name_reel_id"]); };
const input = { gender: "girl" as const, style: "single" as const, letter: "S", requestId: REQ };

beforeEach(() => {
  vi.clearAllMocks();
  pickNames.mockReset(); aiCaption.mockReset(); lock.mockReset();
  lock.mockResolvedValue(null);
  pickNames.mockImplementation(async (_d: unknown, item: { name_count: number }) =>
    ({ kind: "ok", nameIds: first(item.name_count).map((n) => n.id), style: "single", usage: { input: 0, output: 0 }, added: [], skipped: [] }));
  aiCaption.mockResolvedValue({ caption: "A caption. #babynames", caption_style: "story", hashtag_set: "#babynames", source: "ai" });
  world();
});

describe("createReelAction", () => {
  it("inserts a reel and 17 slides (hook, the 15 names from Settings, closing) with vertical prompts, then takes the names with an is-null guard", async () => {
    expect(await A.createReelAction(input)).toEqual({ ok: true, reelId: REQ });
    const [reelRow] = inserts("name_reels") as Record<string, unknown>[];
    expect(reelRow).toMatchObject({ id: REQ, gender: "girl", style: "single", letter: "S", name_theme: null, title: "Unique baby girl names that start with S", theme_id: THEME, voice_id: VOICE, status: "making", subject_age: "random" });
    expect(typeof reelRow.follow_line).toBe("string");
    const slides = inserts("name_reel_slides")[0] as Record<string, unknown>[];
    expect(slides.map((s) => [s.position, s.kind])).toEqual([[0, "hook"], ...first(15).map((_, i) => [i + 1, "name"]), [16, "closing"]]);
    for (const s of slides) { expect(s.reel_id).toBe(REQ); expect(String(s.prompt)).toContain(VERTICAL); expect(String(s.prompt)).not.toContain("square frame"); expect(s.say_as).toBeNull(); }
    // the hook and closing slides keep their two screen lines in name / meaning (big, then small) and say them as one
    expect(slides[0]).toMatchObject({ name: "'S' Names", meaning: "for your baby girl", spoken: "S Names for your baby girl", name_id: null });
    // the voice says just the name; the meaning is kept for the screen
    expect(slides[1]).toMatchObject({ name_id: NAMES[0].id, name: NAMES[0].name, meaning: NAMES[0].meaning, spoken: `${NAMES[0].name}.` });
    expect(slides[16].spoken).toBe(reelRow.follow_line);
    expect(slides[16].name_id).toBeNull();
    expect(`${slides[16].name} ${slides[16].meaning}`).toBe(reelRow.follow_line);
    const claim = updates("names")[0];
    expect(op(claim, "in")![2]).toEqual(first(15).map((n) => n.id));
    expect(op(claim, "is")).toEqual(["is", "name_reel_id", null]);
    expect(patchOf(claim)).toEqual({ name_reel_id: REQ });
    // the caption is saved on the reel; the theme is not marked used
    expect(reelRow.claimed_at).toEqual(expect.any(String));
    const [release, captionSave] = updates("name_reels");
    expect(patchOf(release)).toEqual({ claimed_at: null });
    expect(patchOf(captionSave)).toEqual({ caption: "A caption. #babynames", caption_style: "story", hashtag_set: "#babynames" });
    expect(updates("themes")).toHaveLength(0);
    expect(pickNames.mock.calls[0][1]).toMatchObject({ gender: "girl", style: "single", letter: "S", name_count: 15 });
    expect(pickNames.mock.calls[0][0].minGood).toBe(15);
    noStatusWrites();
  });

  it("takes as many names as Settings > Reels says: 30 names make 32 slides", async () => {
    world({ count: 30 });
    expect(await A.createReelAction(input)).toEqual({ ok: true, reelId: REQ });
    const slides = inserts("name_reel_slides")[0] as Record<string, unknown>[];
    expect(slides).toHaveLength(32);
    expect(slides[31]).toMatchObject({ position: 31, kind: "closing" });
    expect(pickNames.mock.calls[0][1]).toMatchObject({ name_count: 30 });
    expect(pickNames.mock.calls[0][0].minGood).toBe(30);
    expect(op(updates("names")[0], "in")![2]).toEqual(first(30).map((n) => n.id));
  });

  it("Random (null) picks 15 to 30 names for each reel", async () => {
    world({ count: null });
    const random = vi.spyOn(Math, "random").mockReturnValue(0.5);
    try {
      expect((await A.createReelAction(input)).ok).toBe(true);
    } finally {
      random.mockRestore();
    }
    expect(pickNames.mock.calls[0][1]).toMatchObject({ name_count: 23 });
    expect(inserts("name_reel_slides")[0]).toHaveLength(25);
  });

  it("before 027 runs (no setting yet) a reel gets 15 names, so its slides fit the old position check", async () => {
    world({ no027: true });
    expect((await A.createReelAction(input)).ok).toBe(true);
    expect(pickNames.mock.calls[0][1]).toMatchObject({ name_count: 15 });
    expect(inserts("name_reel_slides")[0]).toHaveLength(17);
  });

  it("a name theme makes the hook title, and a letter and a theme together are refused", async () => {
    expect((await A.createReelAction({ ...input, letter: null, nameTheme: "Nature" })).ok).toBe(true);
    expect((inserts("name_reels")[0] as { title: string }).title).toBe("Baby girl names: Nature");
    expect(await A.createReelAction({ ...input, nameTheme: "Nature" })).toMatchObject({ ok: false });
  });

  it("a hold, a retry and a stop give a plain failure and make nothing", async () => {
    pickNames.mockResolvedValueOnce({ kind: "hold", why: "Only 3 good girl names for letter S (8 needed). Add names, then make this post on Today.", usage: { input: 0, output: 0 }, added: [], skipped: [] });
    expect(await A.createReelAction(input)).toEqual({ ok: false, error: "Only 3 good girl names for letter S (8 needed). Add names on the Names page, then try again." });
    for (const kind of ["retry", "stop"]) {
      pickNames.mockResolvedValueOnce({ kind, error: "AI is busy", usage: { input: 0, output: 0 }, added: [], skipped: [] });
      expect(await A.createReelAction(input)).toEqual({ ok: false, error: "AI is busy" });
    }
    expect(inserts("name_reels")).toHaveLength(0);
  });

  it("fails with the Settings message when no voice is picked", async () => {
    world({ voice: null });
    expect(await A.createReelAction(input)).toEqual({ ok: false, error: "Pick a voice in Settings > Reels first." });
    expect(pickNames).not.toHaveBeenCalled();
  });

  it("stops on the Generate lock", async () => {
    lock.mockResolvedValueOnce("The PC is off.");
    expect(await A.createReelAction(input)).toEqual({ ok: false, error: "The PC is off." });
  });

  it("drops the reel when fewer than all its names could be taken", async () => {
    world({ taken: 14 });
    expect(await A.createReelAction(input)).toEqual({ ok: false, error: "Some names were just used in another reel. Try again." });
    expect(fake.queries.some((q) => q.table === "name_reels" && q.ops.some((o) => o[0] === "delete"))).toBe(true);
    noStatusWrites();
  });

  it("drops the reel when its slides cannot be saved", async () => {
    world({ slidesError: true });
    expect((await A.createReelAction(input)).ok).toBe(false);
    expect(fake.queries.some((q) => q.table === "name_reels" && q.ops.some((o) => o[0] === "delete"))).toBe(true);
    expect(updates("names")).toHaveLength(0);
  });

  it("a repeated press with the same request id makes no second reel", async () => {
    world({ exists: true });
    expect(await A.createReelAction(input)).toEqual({ ok: true, reelId: REQ });
    expect(inserts("name_reels")).toHaveLength(0);
    expect(pickNames).not.toHaveBeenCalled();
  });
});

const reRendered = () => {
  const r = updates("name_reels").find((q) => "video_path" in patchOf(q))!;
  expect(patchOf(r)).toEqual({ version: 4, video_path: null, status: "making", attempts: 0, error: null });
  expect(r.ops.filter((o) => o[0] === "eq")).toEqual([["eq", "id", REEL], ["eq", "version", 3]]);
};

describe("editing a reel", () => {
  it("swap frees the old name, takes the new one and bumps both versions", async () => {
    pickNames.mockResolvedValueOnce({ kind: "ok", nameIds: [NAMES[5].id], style: "single", usage: { input: 0, output: 0 }, added: [], skipped: [] });
    expect(await A.swapReelNameAction(SLIDE)).toEqual({ ok: true });
    expect(pickNames.mock.calls[0][1]).toMatchObject({ name_count: 1, gender: "girl", style: "single" });
    expect(pickNames.mock.calls[0][0].minGood).toBe(1);
    const s = updates("name_reel_slides")[0];
    expect(patchOf(s)).toEqual({
      name_id: NAMES[5].id, name: NAMES[5].name, meaning: NAMES[5].meaning, say_as: null, voice_path: null, version: 6,
      spoken: `${NAMES[5].name}.`,
    });
    expect(s.ops.filter((o) => o[0] === "eq")).toEqual([["eq", "id", SLIDE], ["eq", "version", 5]]);
    reRendered();
    const [take, free] = updates("names");
    expect(patchOf(take)).toEqual({ name_reel_id: REEL });
    expect(take.ops.some((o) => o[0] === "is" && o[1] === "name_reel_id" && o[2] === null)).toBe(true);
    expect(patchOf(free)).toEqual({ name_reel_id: null });
    expect(free.ops).toContainEqual(["eq", "id", NAMES[0].id]);
    expect(revalidatePath).toHaveBeenCalledWith("/reels");
    noStatusWrites();
  });
  it("swap puts the new name back when the slide changed meanwhile, and refuses a non-name slide", async () => {
    pickNames.mockResolvedValueOnce({ kind: "ok", nameIds: [NAMES[5].id], style: "single", usage: { input: 0, output: 0 }, added: [], skipped: [] });
    world({ slideUpdateRows: 0 });
    expect((await A.swapReelNameAction(SLIDE)).ok).toBe(false);
    expect(updates("names").map((q) => patchOf(q).name_reel_id)).toEqual([REEL, null]);
    world({ slideRow: slide({ kind: "hook" }) });
    expect((await A.swapReelNameAction(SLIDE)).ok).toBe(false);
  });
  it("swap with a hold gives a failure", async () => {
    pickNames.mockResolvedValueOnce({ kind: "hold", why: "Only 0 good girl names for letter S (1 needed).", usage: { input: 0, output: 0 }, added: [], skipped: [] });
    expect((await A.swapReelNameAction(SLIDE)).ok).toBe(false);
    expect(updates("name_reel_slides")).toHaveLength(0);
  });

  it("remake gives the slide a new seed and no photo, and sets the reel to re-render", async () => {
    expect(await A.remakeReelPhotoAction(SLIDE)).toEqual({ ok: true });
    const p = patchOf(updates("name_reel_slides")[0]);
    expect(p).toMatchObject({ photo_path: null, version: 6 });
    expect(p.seed).not.toBe(77);
    reRendered();
    expect(updates("names")).toHaveLength(0);
  });

  it("say-as changes the spoken name only, clears the voice and re-renders", async () => {
    expect(await A.setSayAsAction(SLIDE, "SEER-sha")).toEqual({ ok: true });
    expect(patchOf(updates("name_reel_slides")[0])).toEqual({ say_as: "SEER-sha", voice_path: null, version: 6, spoken: "SEER-sha." });
    reRendered();
  });
  it("say-as null goes back to the spelling; a bad value is refused", async () => {
    expect(await A.setSayAsAction(SLIDE, null)).toEqual({ ok: true });
    expect(patchOf(updates("name_reel_slides")[0])).toMatchObject({ say_as: null, spoken: "Saoirse." });
    for (const bad of ["", "x".repeat(61), "Sam 2", "a<b"]) expect((await A.setSayAsAction(SLIDE, bad)).ok).toBe(false);
  });

  it("a stale edit fails and changes nothing more", async () => {
    world({ slideUpdateRows: 0 });
    expect(await A.remakeReelPhotoAction(SLIDE)).toEqual({ ok: false, error: expect.stringContaining("just changed") });
    expect(updates("name_reels")).toHaveLength(0);
    world({ reelUpdateRows: 0 });
    expect((await A.setSayAsAction(SLIDE, "Sia")).ok).toBe(false);
  });

  it("retry puts a reel that needs attention back in line with fresh tries", async () => {
    world({ reelRow: reel({ status: "attention" }) });
    expect(await A.retryReelAction(REEL)).toEqual({ ok: true });
    const q = updates("name_reels")[0];
    expect(patchOf(q)).toEqual({ status: "making", attempts: 0, error: null, claimed_at: null });
    expect(q.ops).toContainEqual(["eq", "status", "attention"]);
    expect(updates("name_reel_slides")).toHaveLength(0);
    expect(fake.removed).toEqual([]);
    world({ reelRow: reel({ status: "attention" }), reelUpdateRows: 0 });
    expect((await A.retryReelAction(REEL)).ok).toBe(false);
    world({ reelRow: reel({ status: "ready" }) });
    expect(await A.retryReelAction(REEL)).toEqual({ ok: false, error: "This reel is not waiting for you, so there is nothing to retry." });
    expect(updates("name_reels")).toHaveLength(0);
  });
});

describe("a stale or locked reel", () => {
  const ok = { kind: "ok", nameIds: [NAMES[5].id], style: "single", usage: { input: 0, output: 0 }, added: [], skipped: [] };
  it("swap keeps the new name and frees the old one when only the reel write is stale", async () => {
    pickNames.mockResolvedValueOnce(ok);
    world({ reelUpdateRows: 0 });
    expect((await A.swapReelNameAction(SLIDE)).ok).toBe(false);
    const names = updates("names");
    expect(names.map((q) => patchOf(q).name_reel_id)).toEqual([REEL, null]);
    expect(names[1].ops).toContainEqual(["eq", "id", NAMES[0].id]);
  });
  it("a stale reel version is re-read and the re-render tried once more", async () => {
    world({ reelUpdateSeq: [0, 1], reelRow: reel({ version: 4 }) });
    expect(await A.remakeReelPhotoAction(SLIDE)).toEqual({ ok: true });
    const r = updates("name_reels");
    expect(r).toHaveLength(2);
    expect(patchOf(r[1])).toMatchObject({ version: 5, video_path: null, status: "making" });
    expect(r[1].ops).toContainEqual(["eq", "version", 4]);
  });
  it("swap, remake and say-as are refused on a reel that is on Facebook", async () => {
    for (const fb_state of ["published", "scheduled", "publishing"] as const) {
      world({ reelRow: reel({ fb_state }) });
      for (const r of [await A.swapReelNameAction(SLIDE), await A.remakeReelPhotoAction(SLIDE), await A.setSayAsAction(SLIDE, "Sia")]) {
        expect(r).toEqual({ ok: false, error: "This reel is on Facebook, scheduled, or may already be there, so it can't be changed." });
      }
      expect(updates("name_reel_slides")).toHaveLength(0);
      expect(updates("name_reels")).toHaveLength(0);
      expect(pickNames).not.toHaveBeenCalled();
    }
  });
  it("caption edits stay allowed on a reel that is on Facebook", async () => {
    world({ reelRow: reel({ fb_state: "published" }) });
    expect(await A.saveReelCaptionAction(REEL, "New words. #a")).toEqual({ ok: true });
  });
});

describe("deleteReelAction", () => {
  it("is refused for a reel that is on Facebook", async () => {
    for (const fb_state of ["published", "scheduled", "publishing"] as const) {
      world({ reelRow: reel({ fb_state }) });
      expect((await A.deleteReelAction(REEL)).ok).toBe(false);
    }
    expect(fake.queries.some((q) => q.ops.some((o) => o[0] === "delete"))).toBe(false);
    expect(fake.removed).toHaveLength(0);
  });
  it("removes the reel's files, then the row", async () => {
    world({ reelRow: reel({ fb_state: "failed" }), files: { [`photos/${REEL}`]: ["a.jpg", "b.jpg"], [`video/${REEL}`]: ["v3.mp4"] } });
    expect(await A.deleteReelAction(REEL)).toEqual({ ok: true });
    expect(fake.removed).toEqual([{ bucket: "name-reels", paths: [`photos/${REEL}/a.jpg`, `photos/${REEL}/b.jpg`, `video/${REEL}/v3.mp4`] }]);
    expect(fake.queries.some((q) => q.table === "name_reels" && q.ops.some((o) => o[0] === "delete"))).toBe(true);
    expect(updates("names")).toHaveLength(0);
  });
  it("a reel that is not found fails", async () => {
    world({ reelRow: null });
    expect((await A.deleteReelAction(REEL)).ok).toBe(false);
  });
});

describe("captions", () => {
  it("save keeps the style while the words are the same, and stores the hashtags in the text", async () => {
    expect(await A.saveReelCaptionAction(REEL, "Old caption. #a #b")).toEqual({ ok: true });
    expect(patchOf(updates("name_reels")[0])).toEqual({ caption: "Old caption. #a #b", hashtag_set: "#a #b", caption_style: "story" });
    expect((await A.saveReelCaptionAction(REEL, "x".repeat(5001))).ok).toBe(false);
  });
  it("rewrite writes a new caption against the other reels' captions and saves it", async () => {
    expect(await A.rewriteReelCaptionAction(REEL)).toEqual({ ok: true, caption: "A caption. #babynames" });
    const args = aiCaption.mock.calls[0][0];
    expect(args).toMatchObject({ gender: "girl", style: "single", settings: { caption_ai: true } });
    expect(args.names).toHaveLength(15);
    expect(args.avoid).toContain("story");
    expect(args.history.texts[0]).toBe("Old caption.");
    expect(patchOf(updates("name_reels")[0])).toEqual({ caption: "A caption. #babynames", caption_style: "story", hashtag_set: "#babynames" });
  });
  it("rewrite leaves the caption alone when the AI fails", async () => {
    aiCaption.mockResolvedValueOnce({ caption: "t", caption_style: "template", hashtag_set: "", source: "template" });
    expect((await A.rewriteReelCaptionAction(REEL)).ok).toBe(false);
    expect(updates("name_reels")).toHaveLength(0);
  });
});

describe("no action writes names.status", () => {
  it("only name_reel_id is ever written on names", async () => {
    pickNames.mockResolvedValue({ kind: "ok", nameIds: [NAMES[5].id], style: "single", usage: { input: 0, output: 0 }, added: [], skipped: [] });
    await A.swapReelNameAction(SLIDE);
    pickNames.mockResolvedValue({ kind: "ok", nameIds: first(15).map((n) => n.id), style: "single", usage: { input: 0, output: 0 }, added: [], skipped: [] });
    await A.createReelAction({ ...input, requestId: ID(9) });
    await A.deleteReelAction(REEL);
    expect(updates("names").length).toBeGreaterThan(0);
    noStatusWrites();
  });
});

describe("the files an edit replaces are removed from storage (best effort)", () => {
  const removedPaths = () => fake.removed.flatMap((r) => { expect(r.bucket).toBe("name-reels"); return r.paths; });

  it("remake photo removes the old photo and the old video, after the guarded writes", async () => {
    expect(await A.remakeReelPhotoAction(SLIDE)).toEqual({ ok: true });
    expect(removedPaths().sort()).toEqual(["photos/a.jpg", "video/x.mp4"]);
  });
  it("say-as removes the old voice line and the old video, never the photo", async () => {
    expect(await A.setSayAsAction(SLIDE, "SEER-sha")).toEqual({ ok: true });
    expect(removedPaths().sort()).toEqual(["video/x.mp4", "voice/a.mp3"]);
  });
  it("swap removes the old voice line and the old video", async () => {
    pickNames.mockResolvedValueOnce({ kind: "ok", nameIds: [NAMES[5].id], style: "single", usage: { input: 0, output: 0 }, added: [], skipped: [] });
    expect(await A.swapReelNameAction(SLIDE)).toEqual({ ok: true });
    expect(removedPaths().sort()).toEqual(["video/x.mp4", "voice/a.mp3"]);
  });
  it("nothing is removed when the slide write was stale", async () => {
    world({ slideUpdateRows: 0 });
    expect((await A.remakeReelPhotoAction(SLIDE)).ok).toBe(false);
    expect(fake.removed).toEqual([]);
  });
  it("the old photo goes even when the reel write is stale, but the video stays (the reel still has it)", async () => {
    world({ reelUpdateRows: 0 });
    expect((await A.remakeReelPhotoAction(SLIDE)).ok).toBe(false);
    expect(removedPaths()).toEqual(["photos/a.jpg"]);
  });
  it("after a stale reel version it removes the video the fresh row had", async () => {
    world({ reelUpdateSeq: [0, 1], reelRow: reel({ version: 4, video_path: "video/newer.mp4" }) });
    expect(await A.remakeReelPhotoAction(SLIDE)).toEqual({ ok: true });
    expect(removedPaths()).toContain("video/newer.mp4");
    expect(removedPaths()).not.toContain("video/x.mp4");
  });
  it("a failed remove is only logged: the change stands", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const storage = fake.client.storage;
    (fake.client as { storage: unknown }).storage = { from: (b: string) => ({ ...storage.from(b), remove: async () => ({ data: null, error: { message: "nope" } }) }) };
    expect(await A.remakeReelPhotoAction(SLIDE)).toEqual({ ok: true });
    expect(spy).toHaveBeenCalledWith(expect.stringContaining("could not remove"), expect.anything(), "nope");
    (fake.client as { storage: unknown }).storage = { from: () => ({ remove: async () => { throw new Error("offline"); } }) };
    expect(await A.setSayAsAction(SLIDE, "Sia")).toEqual({ ok: true });
    expect(spy).toHaveBeenCalledWith(expect.stringContaining("could not remove"), expect.anything(), "offline");
    spy.mockRestore();
  });
});

describe("the Facebook lock on edits", () => {
  it("the re-render write needs the reel off Facebook (no state or failed)", async () => {
    expect(await A.remakeReelPhotoAction(SLIDE)).toEqual({ ok: true });
    const r = updates("name_reels").find((q) => "video_path" in patchOf(q))!;
    expect(op(r, "or")).toEqual(["or", "fb_state.is.null,fb_state.eq.failed"]);
  });
  it("unsure (it may already be live) locks swap, remake, say-as and delete", async () => {
    world({ reelRow: reel({ fb_state: "unsure" }) });
    for (const r of [await A.swapReelNameAction(SLIDE), await A.remakeReelPhotoAction(SLIDE), await A.setSayAsAction(SLIDE, "Sia")]) {
      expect(r).toEqual({ ok: false, error: "This reel is on Facebook, scheduled, or may already be there, so it can't be changed." });
    }
    expect(await A.deleteReelAction(REEL)).toEqual({ ok: false, error: expect.stringMatching(/may be there already.*can't be deleted/) });
    expect(updates("name_reel_slides")).toHaveLength(0);
    expect(updates("name_reels")).toHaveLength(0);
    expect(fake.queries.some((q) => q.ops.some((o) => o[0] === "delete"))).toBe(false);
  });
  it("a reel posted from another tab during the name check is not changed, and the new name is put back", async () => {
    pickNames.mockImplementationOnce(async () => {
      w.reelRow = reel({ fb_state: "publishing" });
      return { kind: "ok", nameIds: [NAMES[5].id], style: "single", usage: { input: 0, output: 0 }, added: [], skipped: [] };
    });
    expect(await A.swapReelNameAction(SLIDE)).toEqual({ ok: false, error: "This reel is on Facebook, scheduled, or may already be there, so it can't be changed." });
    expect(updates("name_reel_slides")).toHaveLength(0);
    expect(updates("names").map((q) => patchOf(q).name_reel_id)).toEqual([REEL, null]);
    expect(fake.removed).toEqual([]);
  });
  it("a re-render that loses the race to a post says so", async () => {
    world({ reelUpdateRows: 0 });
    const inner = respond;
    // the re-read after the stale write: another tab is posting it
    respond = (q: Query) => (q.table === "name_reels" && op(q, "maybeSingle") && op(q, "select")![1] === "version, fb_state, video_path"
      ? { data: reel({ fb_state: "publishing" }) } : inner(q));
    expect(await A.remakeReelPhotoAction(SLIDE)).toEqual({ ok: false, error: "This reel is on Facebook, scheduled, or may already be there, so it can't be changed." });
  });
});

describe("Try again with a new voice in Settings", () => {
  const NEW = "NewVoice12345678";
  const list = [{ id: ID(50), version: 2, voice_path: "voice/r/s0-k.mp3" }, { id: ID(51), version: 7, voice_path: "voice/r/s1-k.mp3" }, { id: ID(52), version: 1, voice_path: null }];

  it("the reel takes the voice: every line is cleared with a version bump first, then the reel goes back in line under a new version", async () => {
    world({ voice: NEW, reelRow: reel({ status: "attention", voice_id: VOICE }), slideList: list });
    expect(await A.retryReelAction(REEL)).toEqual({ ok: true });
    const slides = updates("name_reel_slides");
    expect(slides.map(patchOf)).toEqual(list.map((s) => ({ voice_path: null, voice_seconds: null, voice_key: null, version: s.version + 1 })));
    expect(slides.map((q) => q.ops.filter((o) => o[0] === "eq"))).toEqual(list.map((s) => [["eq", "id", s.id], ["eq", "version", s.version]]));
    const [r] = updates("name_reels");
    expect(patchOf(r)).toEqual({ voice_id: NEW, version: 4, video_path: null, status: "making", attempts: 0, error: null, claimed_at: null });
    expect(r.ops.filter((o) => o[0] === "eq")).toEqual([["eq", "id", REEL], ["eq", "version", 3], ["eq", "status", "attention"]]);
    // the slides are cleared while the reel still waits (the PC never takes a reel that needs attention)
    expect(fake.queries.indexOf(r)).toBeGreaterThan(fake.queries.indexOf(slides.at(-1)!));
    expect(fake.removed.flatMap((x) => x.paths).sort()).toEqual(["video/x.mp4", "voice/r/s0-k.mp3", "voice/r/s1-k.mp3"]);
  });
  it("a slide that changed meanwhile stops it: the reel keeps waiting (Try again again finishes it)", async () => {
    world({ voice: NEW, reelRow: reel({ status: "attention", voice_id: VOICE }), slideList: list, slideUpdateSeq: [1, 0] });
    expect(await A.retryReelAction(REEL)).toEqual({ ok: false, error: expect.stringContaining("just changed") });
    expect(updates("name_reels")).toHaveLength(0);
    expect(fake.removed.flatMap((x) => x.paths)).toEqual(["voice/r/s0-k.mp3"]);
  });
  it("the same voice, or no voice in Settings, is a plain Try again", async () => {
    for (const voice of [VOICE, null]) {
      world({ voice, reelRow: reel({ status: "attention", voice_id: VOICE }), slideList: list });
      expect(await A.retryReelAction(REEL)).toEqual({ ok: true });
      expect(updates("name_reel_slides")).toHaveLength(0);
      expect(patchOf(updates("name_reels")[0])).toEqual({ status: "making", attempts: 0, error: null, claimed_at: null });
    }
  });
});
