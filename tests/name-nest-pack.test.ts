import { statSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { packById, type NichePack } from "@/packs";
import { settingsSeed } from "@/packs/seed";
import { brandCss } from "@/packs/theme";
import { validateTagList } from "@/lib/captions/hashtags";
import { parseCtaMessages, validateCtaMessages } from "@/lib/cta/messages";
import { CAPTION_STYLES } from "@/lib/captions/styles";
import catalog from "@/lib/fonts/catalog.json";

// Name Nest (@namenest): a US-only parenting page (spec 2026-10-10-niche-packs-name-nest-design + the owner's
// "US page launch plan"). Every text the pack feeds an AI prompt speaks to American families only.

const NN = packById("name-nest");
const UN = packById("unique-names");
const root = join(__dirname, "..");

/** Every string of the pack that reaches an AI prompt. */
function promptTexts(p: NichePack): Record<string, string> {
  const out: Record<string, string> = {
    postSystem: p.captions.postSystem(240),
    namesSystem: p.suggest.namesSystem({ min: 2, max: 6 }), namesDefaultVibe: p.suggest.namesDefaultVibe,
    themesSystem: p.suggest.themesSystem, themesDefaultVibe: p.suggest.themesDefaultVibe, letterSystem: p.suggest.letterSystem,
    looks: [...p.cards.looks, ...p.cards.childLooks].join("\n"),
  };
  for (const s of CAPTION_STYLES) { out[`style:${s}:boy`] = p.captions.styleGuide[s]("boy"); out[`style:${s}:girl`] = p.captions.styleGuide[s]("girl"); }
  return out;
}

/** Global / Philippine audience framing (bans like "never mention the Philippines" are fine: they name it to forbid it). */
const NON_US = /around the world|global (?:audience|english)|simple global|anyone understands|most (?:are )?in the philippines|filipino (?:mom|mother|audience)|working abroad|overseas|\bOFW\b|others in the US|Africa|Australia/i;

describe("name-nest: US-only prompts", () => {
  it("no global or Philippine audience framing anywhere it feeds an AI", () => {
    for (const [k, v] of Object.entries(promptTexts(NN))) expect([k, v.match(NON_US)?.[0] ?? null]).toEqual([k, null]);
  });

  it("speaks to American families, in American English, with the Tagalog ban kept", () => {
    const t = promptTexts(NN);
    expect(t.postSystem).toMatch(/United States|American/);
    expect(t.postSystem).toMatch(/US spelling/);
    expect(t.postSystem).toMatch(/Tagalog/);
    expect(t.postSystem).toMatch(/@namenest/);
    expect(t.postSystem).not.toMatch(/@unique_names/);
  });

  it("the post caption may use a name's origin and US rank, only as given", () => {
    expect(NN.captions.postSystem(240)).toMatch(/origin, a rank or a fact/);
    expect(NN.captions.styleGuide.fact("girl")).toMatch(/US rank/);
  });
});

describe("name-nest: cards and looks", () => {
  it("ten varied American looks, baby and child forms paired by index", () => {
    expect(NN.cards.looks).toHaveLength(10);
    expect(NN.cards.childLooks).toHaveLength(10);
    const all = NN.cards.looks.join(" | ");
    for (const w of ["light-blond", "deep brown skin", "olive", "golden", "medium-brown", "curls", "coils"]) expect(all).toContain(w);
    expect(all).not.toMatch(/rosy|filipin/i);
    expect(NN.cards.looks.some((l) => UN.cards.looks.includes(l))).toBe(false);
  });

  it("photoshoot themes: American nursery styles with one strawberry-red accent prop", () => {
    const s = NN.suggest.themesSystem;
    for (const w of ["modern farmhouse", "boho neutral", "Scandinavian minimal", "classic Americana", "cozy cabin", "spring garden", "strawberry-red"]) expect(s).toContain(w);
    expect(s).toContain("smooth seamless <color> studio backdrop");
  });
});

describe("name-nest: brand", () => {
  const b = NN.brand;
  it("name, handle, hint and assets", () => {
    expect(b).toMatchObject({ name: "Name Nest", handle: "@namenest", pcFolder: "Name Nest", zipPrefix: "name-nest" });
    expect(b.postingTimeHint).toBe("Best times for US moms: 9–10 pm, 12–2 am, 7–9 am PH time (+1 h after Nov 1)");
    for (const p of [b.assets.icon, b.assets.logo!, ...Object.values(b.assets.login), "/packs/name-nest/logo.svg"]) {
      expect([p, statSync(join(root, "public", p)).isFile()]).toEqual([p, true]);
    }
  });

  it("strawberry red & cream website theme, light and dark", () => {
    expect(b.colors.light).toMatchObject({ accent: "#A8323A", ink: "#2B1E1E", line: "#E8D6D0" });
    expect(Object.keys(b.colors.light).sort()).toEqual(Object.keys(UN.brand.colors.light).sort());
    expect(Object.keys(b.colors.dark).sort()).toEqual(Object.keys(UN.brand.colors.dark).sort());
    expect(brandCss(b.colors)).toContain("--accent:#A8323A");
    expect(brandCss(b.colors)).toContain("html.dark{--bg:#120C0C");
  });

  it("never reuses Unique Names' identity", () => {
    expect(b.handle).not.toBe(UN.brand.handle);
    expect(NN.captionTemplate).not.toBe(UN.captionTemplate);
    const un = new Set(parseCtaMessages(UN.ctaMessages).map((m) => m.toLowerCase()));
    expect(parseCtaMessages(NN.ctaMessages).filter((m) => un.has(m.toLowerCase()))).toEqual([]);
    expect(NN.hashtags.pool).not.toBe(UN.hashtags.pool);
    expect(NN.cardText.titleFont).not.toBe(UN.cardText.titleFont);
    expect(NN.cardText.meaningFont).not.toBe(UN.cardText.meaningFont);
  });
});

describe("name-nest: settings seed", () => {
  const seed = settingsSeed(NN);
  it("handle, tags, closing cards, voice, fonts and the card layout", () => {
    expect(seed).toMatchObject({ handle: "@namenest", hashtags_always: "#namenest", card_layout: "name-nest", title_font: "dmserif", meaning_font: "nunito", mark_font: "nunito" });
    const ids = catalog.fonts.map((f) => f.id);
    for (const f of [seed.title_font, seed.meaning_font, seed.mark_font]) expect(ids).toContain(f);
    expect(validateTagList(seed.hashtag_pool, "pool", 3, 30)).toBeNull();
    expect(seed.hashtag_pool.split(" ")).toHaveLength(12);
    expect(validateTagList(seed.hashtags_always, "always", 1, 2)).toBeNull();
    expect(NN.voices.house.map((v) => v.id)).toContain(seed.reel_voice_id);
  });

  it("eight valid closing-card messages, none of them bait", () => {
    expect(validateCtaMessages(seed.cta_messages)).toBeNull();
    const list = parseCtaMessages(seed.cta_messages);
    expect(list).toHaveLength(8);
    for (const m of list) expect([m, /\b(?:like|share|comment|tag)\b/i.test(m)]).toEqual([m, false]);
  });
});

describe("NICHE=name-nest: the engine reads the Name Nest pack", () => {
  const saved = process.env.NICHE;
  afterEach(() => {
    if (saved === undefined) delete process.env.NICHE;
    else process.env.NICHE = saved;
    vi.resetModules();
  });

  it("captions, card prompts and the browser brand", async () => {
    process.env.NICHE = "name-nest";
    vi.resetModules();
    const { CAPTION_SYSTEM } = await import("@/lib/ai/caption");
    const { LOOKS } = await import("@/lib/planner/prompt");
    const { brand } = await import("@/packs/shared");
    const { HASHTAGS_ALWAYS_DEFAULT } = await import("@/lib/captions/hashtags");
    expect(CAPTION_SYSTEM).toContain("@namenest");
    expect(LOOKS).toEqual(NN.cards.looks);
    expect(brand().name).toBe("Name Nest");
    expect(HASHTAGS_ALWAYS_DEFAULT).toBe("#namenest");
  });
});

describe("name-nest: its own caption checks", () => {
  it("a brand voice that says what the post is; the US abbreviation is fine", () => {
    const p = NN.captions.postProblem!;
    expect(p("Hazel and Olivia, two sweet baby girl names ranked #1 in the US.")).toBeNull();
    expect(p("I hope these baby boy names help.")).toMatch(/speaks as a person/);
    expect(p("Our favorite baby girl names this fall.")).toMatch(/speaks as a person/);
    expect(p("Picking a name takes real care.")).toMatch(/baby boy names or baby girl names/);
    expect(UN.captions.postProblem).toBeUndefined();
  });
});
