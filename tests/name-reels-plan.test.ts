import { describe, expect, it } from "vitest";
import { buildCoverPrompt, buildCtaPrompt, buildPrompt, sessionShots, pickSubject, type ThemePromptFields } from "@/lib/planner";
import { packById } from "@/packs";
import { REEL_NAMES_MAX, REEL_NAMES_MIN, VERTICAL, isReelNameCount, joinLines, reelNameCount, sayAsProblem, spokenFor, toVertical } from "@/lib/name-reels/plan";
import { reelPrompts } from "@/lib/name-reels/prompts";
import type { ThemeRow } from "@/lib/db/types";

const UN = packById("unique-names").reels;
const NN = packById("name-nest").reels;
const theme: ThemeRow = {
  id: "t1", title: "Boho Pampas", gender: "girl", backdrop: "smooth seamless chocolate brown studio backdrop with a soft darker vignette",
  outfit: "a tiny cream knitted romper with a little collar", props: "wicker basket, pampas grass, felt bunny",
  lighting: "soft warm light from the left", palette: "brown, cream and soft gold", status: "available", sort_order: 1,
  used_on: null, preview_card_id: null, created_at: "", updated_at: "",
};
const fields: ThemePromptFields = theme;

describe("toVertical", () => {
  it("replaces the square phrase in the real prompt builders' output", () => {
    const subject = pickSubject("k", "1");
    const cover = packById("unique-names").cards.cover!.poses[0];
    const prompts = [
      buildPrompt(fields, sessionShots("sitter")[0].text, "girl", subject),
      buildPrompt(fields, sessionShots("sitter")[1].text, "girl", subject, "felt bunny"),
      buildCoverPrompt(fields, "girl", subject, cover, "top"),
      buildCtaPrompt(fields, "girl", subject),
    ];
    for (const p of prompts) {
      expect(p).toContain("Composition: square frame");
      const v = toVertical(p);
      expect(v).not.toContain("square frame");
      expect(v).toContain(VERTICAL);
    }
  });
  it("throws when the prompt has no square frame", () => {
    expect(() => toVertical("a baby, Composition: wide")).toThrow();
  });
});

describe("reelPrompts", () => {
  it("plans a hook, the names and a closing slide, all vertical, with stable seeds (15 and 30 names)", () => {
    for (const n of [REEL_NAMES_MIN, REEL_NAMES_MAX]) {
      const plan = reelPrompts(theme, "girl", "random", n, "reel-1");
      expect(plan.map((p) => p.kind)).toEqual(["hook", ...Array(n).fill("name"), "closing"]);
      expect(plan.map((p) => p.position)).toEqual([...Array(n + 2).keys()]);
      for (const p of plan) { expect(p.prompt).toContain(VERTICAL); expect(p.prompt).not.toContain("square frame"); }
      expect(plan.map((p) => p.seed)).toEqual(reelPrompts(theme, "girl", "random", n, "reel-1").map((p) => p.seed));
      expect(new Set(plan.map((p) => p.seed)).size).toBe(plan.length);
      expect(plan[0].shot).toMatch(/^front card: /);
      expect(plan[n + 1].shot).toMatch(/^closing card: /);
    }
  });
  it("works for a fixed age and for a page without front-card poses", () => {
    expect(reelPrompts(theme, "girl", "3", REEL_NAMES_MAX, "reel-2")).toHaveLength(REEL_NAMES_MAX + 2);
    expect(packById("name-nest").cards.cover).toBeUndefined();
  });
});

describe("spokenFor", () => {
  it("says the title, just the name, and the follow line", () => {
    expect(spokenFor("hook", { title: "Unique baby girl names" }, UN)).toBe("Unique baby girl names");
    expect(spokenFor("name", { name: "Sienna" }, UN)).toBe("Sienna.");
    expect(spokenFor("closing", { follow: "Follow for more baby names." }, UN)).toBe("Follow for more baby names.");
  });
  it("uses say-as for the spoken name; a blank say-as falls back to the spelling", () => {
    expect(spokenFor("name", { name: "Saoirse", sayAs: "SEER-sha" }, UN)).toBe("SEER-sha.");
    expect(spokenFor("name", { name: "Saoirse", sayAs: "  " }, UN)).toBe("Saoirse.");
  });
});

describe("names per reel", () => {
  it("takes a saved count of 15 to 30", () => {
    expect(reelNameCount(15)).toBe(15);
    expect(reelNameCount(30)).toBe(30);
    for (const n of [15, 22, 30]) expect(isReelNameCount(n)).toBe(true);
    for (const n of [14, 31, 8, 20.5, "20", null, undefined]) expect(isReelNameCount(n)).toBe(false);
  });
  it("Random (null), nothing saved, or a bad value picks 15 to 30, every count possible", () => {
    expect(reelNameCount(null, () => 0)).toBe(15);
    expect(reelNameCount(undefined, () => 0.999999)).toBe(30);
    expect(reelNameCount(8, () => 0.5)).toBe(23);
    const seen = new Set(Array.from({ length: 16 }, (_, i) => reelNameCount(null, () => i / 16)));
    expect([...seen].sort((a, b) => a - b)).toEqual(Array.from({ length: 16 }, (_, i) => 15 + i));
    expect(reelNameCount(null, () => 1)).toBe(30); // a generator that returns 1 still stays in range
  });
});

describe("sayAsProblem", () => {
  it("takes letters, spaces, hyphens and apostrophes, 1 to 60", () => {
    expect(sayAsProblem("SEER-sha")).toBeNull();
    expect(sayAsProblem("O'Neil Ann")).toBeNull();
    expect(sayAsProblem("")).not.toBeNull();
    expect(sayAsProblem("a".repeat(61))).not.toBeNull();
    expect(sayAsProblem("Sam1")).not.toBeNull();
  });
});

describe("pack reel texts", () => {
  it("Unique Names hook titles", () => {
    expect(UN.hookTitle({ gender: "girl", letter: "S" })).toBe("Unique baby girl names that start with S");
    expect(UN.hookTitle({ gender: "boy", nameTheme: "Nature" })).toBe("Baby boy names: Nature");
    expect(UN.hookTitle({ gender: "girl" })).toBe("Unique baby girl names");
  });
  it("Name Nest hook titles", () => {
    expect(NN.hookTitle({ gender: "girl", letter: "S" })).toBe("Baby girl names that start with S");
    expect(NN.hookTitle({ gender: "boy", nameTheme: "Nature" })).toBe("Baby boy names: Nature");
    expect(NN.hookTitle({ gender: "boy" })).toBe("Baby boy names parents love");
  });
  it("nameLine says just the name (the meaning is on screen only)", () => {
    expect(UN.nameLine("Sienna")).toBe("Sienna.");
    expect(NN.nameLine("Arlo")).toBe("Arlo.");
  });
  it("both packs have 6 closing pairs (a big line and a small line)", () => {
    for (const p of [UN, NN]) {
      expect(p.follows).toHaveLength(6);
      for (const f of p.follows) { expect(f.main.length).toBeGreaterThan(0); expect(f.second.length).toBeGreaterThan(0); expect(joinLines(f).length).toBeLessThanOrEqual(120); }
    }
    expect(UN.follows[0]).toEqual({ main: "Want more baby names?", second: "Please follow us." });
  });
  it("hook lines: the topic big, who it is for small (like the owner's reference)", () => {
    expect(UN.hookLines({ gender: "boy", nameTheme: "Biblical" })).toEqual({ main: "Biblical", second: "names for your baby boy" });
    expect(UN.hookLines({ gender: "girl", nameTheme: " Nature  names " })).toEqual({ main: "Nature", second: "names for your baby girl" });
    expect(UN.hookLines({ gender: "girl", letter: "s" })).toEqual({ main: "'S' Names", second: "for your baby girl" });
    expect(UN.hookLines({ gender: "boy" })).toEqual({ main: "Unique", second: "names for your baby boy" });
    expect(NN.hookLines({ gender: "girl" })).toEqual({ main: "Baby Girl Names", second: "parents love" });
  });
  it("joinLines says the two lines as one, 'S' as S, apostrophes kept", () => {
    expect(joinLines({ main: "Biblical", second: "names for your baby boy" })).toBe("Biblical names for your baby boy");
    expect(joinLines({ main: "'S' Names", second: "for your baby girl" })).toBe("S Names for your baby girl");
    expect(joinLines({ main: "More names are coming", second: "Follow so you don't miss them." })).toBe("More names are coming Follow so you don't miss them.");
  });
});
