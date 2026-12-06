import { describe, expect, it } from "vitest";
import { buildCoverPrompt, buildCtaPrompt, buildPrompt, sessionShots, pickSubject, type ThemePromptFields } from "@/lib/planner";
import { packById } from "@/packs";
import { REEL_NAMES, VERTICAL, sayAsProblem, spokenFor, toVertical } from "@/lib/name-reels/plan";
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
  it("plans a hook, the names and a closing slide, all vertical, with stable seeds", () => {
    const plan = reelPrompts(theme, "girl", "random", REEL_NAMES, "reel-1");
    expect(plan.map((p) => p.kind)).toEqual(["hook", ...Array(REEL_NAMES).fill("name"), "closing"]);
    expect(plan.map((p) => p.position)).toEqual([...Array(REEL_NAMES + 2).keys()]);
    for (const p of plan) { expect(p.prompt).toContain(VERTICAL); expect(p.prompt).not.toContain("square frame"); }
    expect(plan.map((p) => p.seed)).toEqual(reelPrompts(theme, "girl", "random", REEL_NAMES, "reel-1").map((p) => p.seed));
    expect(new Set(plan.map((p) => p.seed)).size).toBe(plan.length);
    expect(plan[0].shot).toMatch(/^front card: /);
    expect(plan[9].shot).toMatch(/^closing card: /);
  });
  it("works for a fixed age and for a page without front-card poses", () => {
    expect(reelPrompts(theme, "girl", "3", REEL_NAMES, "reel-2")).toHaveLength(10);
    expect(packById("name-nest").cards.cover).toBeUndefined();
  });
});

describe("spokenFor", () => {
  it("says the title, the name line and the follow line", () => {
    expect(spokenFor("hook", { title: "Unique baby girl names" }, UN)).toBe("Unique baby girl names");
    expect(spokenFor("name", { name: "Sienna", meaning: "orange-red" }, UN)).toBe("Sienna. It means orange-red.");
    expect(spokenFor("closing", { follow: "Follow for more baby names." }, UN)).toBe("Follow for more baby names.");
  });
  it("uses say-as for the spoken name only, never the meaning", () => {
    expect(spokenFor("name", { name: "Saoirse", meaning: "freedom", sayAs: "SEER-sha" }, UN)).toBe("SEER-sha. It means freedom.");
    expect(spokenFor("name", { name: "Saoirse", meaning: "freedom", sayAs: "  " }, UN)).toBe("Saoirse. It means freedom.");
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
  it("nameLine drops a trailing period and keeps the case", () => {
    expect(UN.nameLine("Sienna", "orange-red.")).toBe("Sienna. It means orange-red.");
    expect(UN.nameLine("Arlo", "Peak of the hill")).toBe("Arlo. It means Peak of the hill.");
    expect(NN.nameLine("Arlo", "peak ")).toBe("Arlo. It means peak.");
  });
  it("both packs have 6 follow lines", () => {
    expect(UN.followLines).toHaveLength(6);
    expect(NN.followLines).toHaveLength(6);
  });
});
