import { describe, expect, it } from "vitest";
import {
  AFTERNOON, MIN_GOOD_NAMES, MORNING, addDays, dayLabel, firstDay, labelText, lastFacebook, manilaDay, nextLabel, planProblems, planRun, styleFor,
} from "@/lib/autopilot/plan";
import { seededRandom } from "@/lib/planner/random";

const THEMES = ["Unique and modern", "Biblical"];
const minuteOfDay = (iso: string) => { const d = new Date(Date.parse(iso) + 8 * 3600_000); return d.getUTCHours() * 60 + d.getUTCMinutes(); };

describe("the name flow", () => {
  it("goes A..Z, then the name themes in order, then back to A", () => {
    expect(nextLabel(null, THEMES)).toEqual({ letter: "A", nameTheme: null });
    expect(nextLabel({ letter: "R", nameTheme: null }, THEMES)).toEqual({ letter: "S", nameTheme: null });
    expect(nextLabel({ letter: "Z", nameTheme: null }, THEMES)).toEqual({ letter: null, nameTheme: "Unique and modern" });
    expect(nextLabel({ letter: null, nameTheme: "unique and MODERN" }, THEMES)).toEqual({ letter: null, nameTheme: "Biblical" });
    expect(nextLabel({ letter: null, nameTheme: "Biblical" }, THEMES)).toEqual({ letter: "A", nameTheme: null });
    expect(nextLabel({ letter: null, nameTheme: "Removed theme" }, THEMES)).toEqual({ letter: null, nameTheme: "Unique and modern" });
    expect(nextLabel({ letter: "Z", nameTheme: null }, [])).toEqual({ letter: "A", nameTheme: null });
  });
  it("skips a letter that is short of names (letterOk), like Z goes on to the themes", () => {
    const noU = (l: string) => l !== "U";
    expect(nextLabel({ letter: "T", nameTheme: null }, THEMES, noU)).toEqual({ letter: "V", nameTheme: null });
    expect(nextLabel({ letter: "S", nameTheme: null }, THEMES, noU)).toEqual({ letter: "T", nameTheme: null });
    expect(nextLabel({ letter: "Z", nameTheme: null }, THEMES, noU)).toEqual({ letter: null, nameTheme: "Unique and modern" });
    const noYZ = (l: string) => l !== "Y" && l !== "Z";
    expect(nextLabel({ letter: "X", nameTheme: null }, THEMES, noYZ)).toEqual({ letter: null, nameTheme: "Unique and modern" });
    expect(nextLabel({ letter: "X", nameTheme: null }, [], noYZ)).toEqual({ letter: "A", nameTheme: null });
    const noA = (l: string) => l !== "A";
    expect(nextLabel(null, THEMES, noA)).toEqual({ letter: "B", nameTheme: null });
    expect(nextLabel({ letter: null, nameTheme: "Biblical" }, THEMES, noA)).toEqual({ letter: "B", nameTheme: null });
    expect(nextLabel({ letter: "Z", nameTheme: null }, [], noA)).toEqual({ letter: "B", nameTheme: null });
  });
  it("when no letter is ok, the flow is as before (no endless loop)", () => {
    const none = () => false;
    expect(nextLabel({ letter: "T", nameTheme: null }, THEMES, none)).toEqual({ letter: "U", nameTheme: null });
    expect(nextLabel({ letter: "Z", nameTheme: null }, [], none)).toEqual({ letter: "A", nameTheme: null });
    expect(nextLabel(null, [], none)).toEqual({ letter: "A", nameTheme: null });
  });
});

describe("days", () => {
  const now = Date.parse("2026-11-20T03:00:00Z"); // Fri Nov 20, 11 AM Manila
  it("starts the day after the last Facebook post, never before tomorrow", () => {
    expect(manilaDay(now)).toBe("2026-11-20");
    expect(addDays("2026-11-30", 1)).toBe("2026-12-01");
    expect(firstDay(null, now)).toBe("2026-11-21");
    expect(firstDay("2026-11-19T05:29:00Z", now)).toBe("2026-11-21");
    expect(firstDay("2026-11-24T05:29:00Z", now)).toBe("2026-11-25");
    expect(firstDay("2026-11-24T17:30:00Z", now)).toBe("2026-11-26"); // 1:30 AM Nov 25 in Manila
    expect(dayLabel("2026-11-21")).toBe("Sat, Nov 21");
  });
  it("finds the last Facebook time and the last letter or theme", () => {
    const posts = [
      { fb_state: "scheduled", fb_scheduled_for: "2026-11-19T05:29:00Z", posted_at: "2026-11-19T05:29:00Z", letter: "R", name_theme: null },
      { fb_state: "published", fb_scheduled_for: null, posted_at: "2026-11-18T01:30:00Z", letter: "Q", name_theme: null },
      { fb_state: "failed", fb_scheduled_for: null, posted_at: "2026-11-25T01:30:00Z", letter: "Z", name_theme: null },
      { fb_state: "published", fb_scheduled_for: null, posted_at: "2026-11-20T01:00:00Z", letter: null, name_theme: null },
    ] as const;
    expect(lastFacebook([...posts])).toEqual({ at: "2026-11-20T01:00:00Z", label: { letter: "R", nameTheme: null } });
    expect(lastFacebook([])).toEqual({ at: null, label: null });
  });
});

describe("planRun", () => {
  const plan = (rng = seededRandom(7)) => planRun({ firstDay: "2026-11-21", days: 7, last: { letter: "R", nameTheme: null }, themes: THEMES, minImages: 6, maxImages: 26, rng });
  it("two posts a day, one boy and one girl, letters S..Y", () => {
    const items = plan();
    expect(items).toHaveLength(14);
    for (let d = 0; d < 7; d++) {
      const day = items.filter((i) => i.day === addDays("2026-11-21", d));
      expect(day.map((i) => i.slot)).toEqual(["morning", "afternoon"]);
      expect(day.map((i) => i.gender).sort()).toEqual(["boy", "girl"]);
      expect(new Set(day.map((i) => i.letter)).size).toBe(1);
    }
    expect([...new Set(items.map((i) => i.letter))]).toEqual(["S", "T", "U", "V", "W", "X", "Y"]);
  });
  it("random minutes inside the windows, different from day to day, and random morning gender", () => {
    const items = plan();
    const mornings = items.filter((i) => i.slot === "morning").map((i) => minuteOfDay(i.scheduledFor));
    const afternoons = items.filter((i) => i.slot === "afternoon").map((i) => minuteOfDay(i.scheduledFor));
    expect(mornings.every((m) => m >= MORNING.from && m <= MORNING.to)).toBe(true);
    expect(afternoons.every((m) => m >= AFTERNOON.from && m <= AFTERNOON.to)).toBe(true);
    expect(new Set(mornings).size).toBeGreaterThan(3);
    expect(new Set(items.filter((i) => i.slot === "morning").map((i) => i.gender)).size).toBe(2);
    expect(items.every((i) => i.nameCount >= 8 && i.nameCount <= 14)).toBe(true);
  });
  it("8 to 14 names a post: 10 to 16 cards with the front and closing cards (owner, 2026-11-21)", () => {
    const at = (r: number) => planRun({ firstDay: "2026-11-21", days: 1, last: null, themes: [], minImages: 6, maxImages: 26, rng: () => r });
    expect(at(0).every((i) => i.nameCount === 8)).toBe(true);
    expect(at(0.999).every((i) => i.nameCount === 14)).toBe(true);
    expect(MIN_GOOD_NAMES).toBe(8);
  });
  it("letterOk skips short letters day by day (S, T, V, W...); without it the plan is unchanged", () => {
    const skipped = planRun({ firstDay: "2026-11-21", days: 7, last: { letter: "R", nameTheme: null }, themes: THEMES, minImages: 6, maxImages: 26, rng: seededRandom(7), letterOk: (l) => l !== "U" && l !== "X" });
    expect([...new Set(skipped.map((i) => i.letter ?? i.nameTheme))]).toEqual(["S", "T", "V", "W", "Y", "Z", "Unique and modern"]);
    expect(plan()).toEqual(planRun({ firstDay: "2026-11-21", days: 7, last: { letter: "R", nameTheme: null }, themes: THEMES, minImages: 6, maxImages: 26, rng: seededRandom(7), letterOk: undefined }));
    expect(planRun({ firstDay: "2026-11-21", days: 7, last: { letter: "R", nameTheme: null }, themes: THEMES, minImages: 6, maxImages: 26, rng: seededRandom(7), letterOk: () => true })).toEqual(plan());
  });
  it("keeps the name count inside the settings min/max", () => {
    const items = planRun({ firstDay: "2026-11-21", days: 1, last: null, themes: [], minImages: 6, maxImages: 9, rng: () => 0.99 });
    expect(items.every((i) => i.nameCount === 9)).toBe(true);
  });
});

describe("planProblems", () => {
  it("says when a gender runs out of photoshoot themes, and from which day", () => {
    const items = planRun({ firstDay: "2026-11-21", days: 3, last: null, themes: [], minImages: 6, maxImages: 26, rng: seededRandom(1) });
    expect(planProblems(items, { boy: 3, girl: 3 })).toEqual([]);
    expect(planProblems(items, { boy: 3, girl: 1 })).toEqual(["Only 1 girl photoshoot theme is left: the girl posts from Sun, Nov 22 will be held. Add girl themes first."]);
    expect(labelText({ letter: "S" })).toBe("Letter S");
    expect(labelText({ letter: null, nameTheme: "Biblical" })).toBe("Biblical names");
  });
  it("says when the plan reaches past Facebook's 29 days (the posts after it would be held)", () => {
    const now = Date.parse("2026-11-20T03:00:00Z"); // Fri Nov 20, 11:00 AM Manila; the limit is Sat Dec 19, 11:00 AM
    const near = planRun({ firstDay: "2026-11-21", days: 7, last: null, themes: [], minImages: 6, maxImages: 26, rng: seededRandom(1) });
    expect(planProblems(near, { boy: 9, girl: 9 }, now)).toEqual([]);
    const far = planRun({ firstDay: "2026-12-15", days: 7, last: null, themes: [], minImages: 6, maxImages: 26, rng: seededRandom(1) });
    expect(planProblems(far, { boy: 9, girl: 9 }, now)).toEqual(["Facebook schedules up to 29 days ahead: the posts after Sat, Dec 19, 11:00 AM would be held. Pick fewer days."]);
    // Without a clock (older callers) only the theme check runs.
    expect(planProblems(far, { boy: 9, girl: 9 })).toEqual([]);
  });
});

describe("styleFor", () => {
  const pairs = Array.from({ length: 200 }, (_, k) => addDays("2026-12-01", k)).flatMap((day) => (["morning", "afternoon"] as const).map((slot) => ({ day, slot })));
  it("is deterministic", () => {
    expect(styleFor("2026-12-07", "morning")).toBe(styleFor("2026-12-07", "morning"));
    expect(pairs.slice(0, 20).map((p) => styleFor(p.day, p.slot))).toEqual(pairs.slice(0, 20).map((p) => styleFor(p.day, p.slot)));
  });
  it("gives single to about 1 post in 4 (20-30% of 400 day/slot pairs), two-word to the rest", () => {
    const single = pairs.filter((p) => styleFor(p.day, p.slot) === "single").length;
    expect(pairs).toHaveLength(400);
    expect(single / 400).toBeGreaterThanOrEqual(0.2);
    expect(single / 400).toBeLessThanOrEqual(0.3);
    expect(new Set(pairs.map((p) => styleFor(p.day, p.slot)))).toEqual(new Set(["single", "two-word"]));
  });
  it("varies per post: over 365 days at least 100 days have two different slot styles", () => {
    const mixed = Array.from({ length: 365 }, (_, k) => addDays("2026-12-01", k)).filter((d) => styleFor(d, "morning") !== styleFor(d, "afternoon")).length;
    expect(mixed).toBeGreaterThanOrEqual(100);
  });
  it("planRun items carry it", () => {
    const items = planRun({ firstDay: "2026-11-21", days: 7, last: null, themes: THEMES, minImages: 6, maxImages: 26, rng: seededRandom(3) });
    expect(items.every((i) => i.style === styleFor(i.day, i.slot))).toBe(true);
  });
});
