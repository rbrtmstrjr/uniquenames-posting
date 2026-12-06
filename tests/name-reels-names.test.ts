import { describe, expect, it, vi } from "vitest";
import { fakeSupabase } from "./helpers/fake-supabase";
import type { RepoName } from "@/lib/autopilot/repo";
import { isReelStock, reelNamesDeps } from "@/lib/name-reels/names";
import { pickNames } from "@/lib/autopilot/names-step";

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
    const d = reelNamesDeps(fake.client as never, { gender: "girl", style: "single" });
    await d.repo.skipName("n1", "note");
    expect(fake.queries).toHaveLength(0);
  });
  it("reads the names with their reel", async () => {
    const fake = fakeSupabase((q) => (q.table === "names" ? { data: [nm("Ava")] } : undefined));
    const d = reelNamesDeps(fake.client as never, { gender: "girl", style: "single" });
    expect(await d.repo.allNames()).toHaveLength(1);
    expect(fake.queries[0].ops[0]).toEqual(["select", "id, name, meaning, gender, style, status, autopilot_note, name_reel_id"]);
  });
  it("picks used names too, and never skips a name the check rejects", async () => {
    const names = ["Ava", "Mia", "Zoe", "Ivy", "Eva", "Ana", "Uma", "Ada", "Amy", "Eli"].map((n, i) => nm(n, { status: i < 3 ? "used" : "available" }));
    names.push(nm("Old", { name_reel_id: "r1" }), nm("Gone", { status: "skip" }));
    const fake = fakeSupabase((q) => (q.table === "names" ? { data: names } : undefined));
    const base = reelNamesDeps(fake.client as never, { gender: "girl", style: "single" });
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
