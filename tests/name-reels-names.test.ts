import { describe, expect, it, vi } from "vitest";
import { fakeSupabase } from "./helpers/fake-supabase";
import type { RepoName } from "@/lib/autopilot/repo";
import { isReelStock, reelNamesDeps } from "@/lib/name-reels/names";
import { pickNames, type NamesDeps } from "@/lib/autopilot/names-step";
import { namesJudgePrompt, type NameTarget } from "@/lib/autopilot/judge-names";
import { reelHold } from "@/lib/name-reels/create";

const nm = (name: string, o: Partial<RepoName> = {}): RepoName => ({ id: `n-${name}`, name, meaning: "a meaning", gender: "girl", style: "single", status: "available", name_reel_id: null, ...o });

describe("isReelStock", () => {
  it("takes available and used names that are on no reel", () => {
    expect(isReelStock(nm("Ava"), "girl", "single")).toBe(true);
    expect(isReelStock(nm("Ava", { status: "used" }), "girl", "single")).toBe(true);
    expect(isReelStock(nm("Ava", { name_reel_id: undefined }), "girl", "single")).toBe(true);
  });
  it("rejects skip, pending, reserved and names already in a reel", () => {
    for (const status of ["skip", "pending", "reserved"] as const) expect(isReelStock(nm("Ava", { status }), "girl", "single")).toBe(false);
    expect(isReelStock(nm("Ava", { name_reel_id: "r1" }), "girl", "single")).toBe(false);
    expect(isReelStock(nm("Ava", { status: "used", name_reel_id: "r1" }), "girl", "single")).toBe(false);
  });
});

describe("reelNamesDeps", () => {
  it("never skips: the real skip is not called, the names are not written", async () => {
    const fake = fakeSupabase((q) => (q.table === "names" ? { data: [] } : undefined));
    const d = reelNamesDeps(fake.client as never, { gender: "girl", style: "single", minGood: 8 });
    await d.repo.skipName("n1", "note");
    expect(fake.queries).toHaveLength(0);
  });
  it("reads the names with their reel", async () => {
    const fake = fakeSupabase((q) => (q.table === "names" ? { data: [nm("Ava")] } : undefined));
    const d = reelNamesDeps(fake.client as never, { gender: "girl", style: "single", minGood: 8 });
    expect(await d.repo.allNames()).toHaveLength(1);
    expect(fake.queries[0].ops[0]).toEqual(["select", "id, name, meaning, gender, style, status, autopilot_note, name_reel_id"]);
  });
  it("picks used names too, and never skips a name the check rejects", async () => {
    const names = ["Ava", "Mia", "Zoe", "Ivy", "Eva", "Ana", "Uma", "Ada", "Amy", "Eli"].map((n, i) => nm(n, { status: i < 3 ? "used" : "available" }));
    names.push(nm("Old", { name_reel_id: "r1" }), nm("Gone", { status: "skip" }));
    const fake = fakeSupabase((q) => (q.table === "names" ? { data: names } : undefined));
    const base = reelNamesDeps(fake.client as never, { gender: "girl", style: "single", minGood: 8 });
    const judge = vi.fn(async (i: { names: { name: string; meaning: string }[] }) => ({
      ok: true as const, usage: { input: 1, output: 1 },
      data: i.names.map((n) => ({ name: n.name, good: n.name !== "Amy", fits: true, reason: "no", meaning: n.meaning, meaning_wrong: false, appeal: 5 })),
    }));
    const writes: string[] = [];
    const d = { ...base, judge, suggest: vi.fn(), rng: () => 0.5, repo: { ...base.repo, skipName: vi.fn(async (id: string) => { writes.push(id); }) } };
    const r = await pickNames(d, { gender: "girl", letter: null, name_theme: "Short", name_count: 8, style: "single" }, null);
    expect(r.kind).toBe("ok");
    const ids = r.kind === "ok" ? r.nameIds : [];
    expect(ids).toHaveLength(8);
    expect(ids).toContain("n-Ava");
    expect(ids).not.toContain("n-Old");
    expect(ids).not.toContain("n-Gone");
    expect(ids).not.toContain("n-Amy");
    // the judge never saw the reel name or the skipped name
    const seen = judge.mock.calls.flatMap((c) => c[0].names.map((n) => n.name));
    expect(seen).not.toContain("Old");
    expect(seen).not.toContain("Gone");
  });
});

describe("a reel with no letter and no theme (the form's default topic)", () => {
  /** A judge fake that builds the real prompt for every batch and passes the names listed as good. */
  const judgeSeeing = (prompts: string[], good: (name: string) => boolean = () => true) => vi.fn(async (i: Parameters<NamesDeps["judge"]>[0]) => {
    prompts.push(namesJudgePrompt(i));
    return { ok: true as const, usage: { input: 1, output: 1 },
      data: i.names.map((n) => ({ name: n.name, good: good(n.name), fits: true, reason: "", meaning: n.meaning, meaning_wrong: false, appeal: 5 })) };
  });
  const depsFor = (names: RepoName[], judge: NamesDeps["judge"], suggest: NamesDeps["suggest"]): NamesDeps =>
    ({ repo: { allNames: async () => names, skipName: async () => {}, setMeaning: async () => {}, addNames: async () => [] }, judge, suggest, rng: () => 0.5, minGood: 8 });
  const item = { gender: "boy" as const, letter: null, name_theme: null, name_count: 8, style: "single" as const };

  it("the check is told that any good, real, usable name fits (never an empty theme)", async () => {
    const prompts: string[] = [];
    const names = ["Arlo", "Beau", "Cole", "Dean", "Ezra", "Finn", "Gage", "Hugo", "Ivan"].map((n) => nm(n, { gender: "boy" }));
    const judge = judgeSeeing(prompts);
    const r = await pickNames(depsFor(names, judge, vi.fn()), item, null);
    expect(r.kind).toBe("ok");
    expect(judge.mock.calls[0][0].target).toEqual({ kind: "any" });
    expect(prompts[0]).toContain("Baby boy names for one post. This post has no letter and no theme: any good, real, usable baby name fits it.");
    expect(prompts[0]).not.toMatch(/""|a "" name|null/);
  });

  it("a hold says how many good boy names there are, with no quoted null", async () => {
    const prompts: string[] = [];
    const suggest = vi.fn(async () => ({ ok: true as const, names: [] }));
    const r = await pickNames(depsFor([nm("Arlo", { gender: "boy" }), nm("Beau", { gender: "boy" }), nm("Zzz", { gender: "boy" })],
      judgeSeeing(prompts, (n) => n !== "Zzz"), suggest), item, null);
    expect(r).toMatchObject({ kind: "hold", why: "Only 2 good boy names (8 needed). Add names, then make this post on Today." });
    expect(reelHold((r as { why: string }).why)).toBe("Only 2 good boy names (8 needed). Add names on the Names page, then try again.");
    expect((suggest.mock.calls[0] as unknown as [{ target: NameTarget }])[0].target).toEqual({ kind: "any" });
  });

  it("Autopilot's letter and theme prompts and hold texts are unchanged", async () => {
    const letter = namesJudgePrompt({ gender: "girl", target: { kind: "letter", letter: "S" }, names: [{ name: "Sia", meaning: "m" }] });
    expect(letter.split("\n")).toEqual(["Baby girl names for one post. Every name must start with the letter S.", "Names (name: the meaning we have):", "- Sia: m"]);
    const theme = namesJudgePrompt({ gender: "girl", target: { kind: "theme", title: "Biblical", hint: "names from the Bible" }, names: [{ name: "Ruth", meaning: "m" }] });
    expect(theme.split("\n")[0]).toBe('Baby girl names for one post. Every name must truly be a "Biblical" name (names from the Bible).');
    const none = vi.fn(async () => ({ ok: true as const, names: [] }));
    const held = async (o: { letter: string | null; name_theme: string | null }) =>
      ((await pickNames(depsFor([], judgeSeeing([]), none), { ...item, gender: "girl", ...o }, null)) as { why: string }).why;
    expect(await held({ letter: "S", name_theme: null })).toBe("Only 0 good girl names for letter S (8 needed). Add names, then make this post on Today.");
    expect(await held({ letter: null, name_theme: "Biblical" })).toBe('Only 0 good girl names for "Biblical" (8 needed). Add names, then make this post on Today.');
  });
});
