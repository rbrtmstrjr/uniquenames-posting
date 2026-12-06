// Pick a post's names (spec: "Names: the parent's-eye check"): the saved names that pass, then AI suggestions (checked
// the same way) while short. Saved names a parent would not choose are skipped with the reason; wrong meanings are
// fixed; a name that only does not fit this post is left alone. Fewer than 8 good names = the post is held.
import type { AutopilotItemRow, Gender, NameStyle } from "@/lib/db/types";
import { startsWith } from "@/lib/series/letter";
import { shuffle } from "@/lib/planner/random";
import type { JudgeResult, Usage } from "./claude-judge";
import type { NameTarget, NameVerdict } from "./judge-names";
import type { AutopilotRepo, RepoName } from "./repo";
import { MIN_GOOD_NAMES } from "./plan";

export const EXTRA_ROUNDS = 2;
/** An extra AI round starts only with this much time left before the deadline: suggestions (up to 50 s) + the check (up to 120 s). */
export const ROUND_NEEDS_MS = 180_000;
/** Asked for on top of the names still missing (the checks drop some). */
export const ASK_EXTRA = 4;
/** Most saved names judged for one post, letter or name theme (one Claude batch, a random sample): stays inside the tick's time. */
export const STOCK_JUDGE_MAX = 60;
/** More than this share of the judged saved names failing = something is off: none is skipped that round. */
export const MAX_SKIP_SHARE = 0.4;
/** Names listed in the "left alone" event. */
const LEFT_ALONE_LISTED = 20;
/** The post's best names by the check's appeal lead it: the 3 a phone shows after the front card (spec 2026-11-21). */
export const TOP_BY_APPEAL = 3;

/** The top TOP_BY_APPEAL by appeal first (a tie keeps the given order), then the rest in the given (random) order. */
export function bestFirst<T extends { appeal: number }>(list: readonly T[]): T[] {
  const top = [...list].sort((a, b) => b.appeal - a.appeal).slice(0, TOP_BY_APPEAL);
  return [...top, ...list.filter((x) => !top.includes(x))];
}

/**
 * Two-word names for one post never share a first or a second word (Stella Rose + Stella Mae, Ava Rose + Mia Rose): the
 * best by appeal are kept first, a later clash is dropped. Names that don't clash fill the rest, in the given order.
 */
export function noRepeatedWords<T extends { name: string; appeal: number }>(list: readonly T[], max: number): T[] {
  const first = new Set<string>();
  const second = new Set<string>();
  const out: T[] = [];
  const keep = (x: T) => {
    const [a, ...rest] = x.name.toLowerCase().split(/\s+/);
    const b = rest.join(" ");
    if (first.has(a) || (b && second.has(b))) return;
    first.add(a);
    if (b) second.add(b);
    out.push(x);
  };
  // The top by appeal choose first, so a clash drops the later (lower) one.
  const top = [...list].sort((x, y) => y.appeal - x.appeal).slice(0, TOP_BY_APPEAL);
  for (const x of top) keep(x);
  for (const x of list) if (!top.includes(x)) keep(x);
  return out.slice(0, max);
}

type Simple = { name: string; meaning: string };
/** A saved name as the stock check sees it (`name_reel_id` is read only for Name Reels). */
export type StockName = Pick<RepoName, "id" | "name" | "meaning" | "gender" | "style" | "status" | "autopilot_note" | "name_reel_id">;
export interface NamesDeps {
  repo: Pick<AutopilotRepo, "allNames" | "skipName" | "setMeaning" | "addNames">;
  judge: (i: { gender: Gender; target: NameTarget; names: Simple[] }) => Promise<JudgeResult<NameVerdict[]>>;
  suggest: (i: { gender: Gender; style: NameStyle; target: NameTarget; want: number; allNames: string[]; existing: string[] }) => Promise<{ ok: true; names: Simple[] } | { ok: false; error: string }>;
  rng: () => number;
  /** Which saved names are stock for this list. Default (Autopilot's posts): the available ones. Name Reels also take used names. */
  isStock?: (n: StockName) => boolean;
  /** How many good names the list needs before it is held. Default MIN_GOOD_NAMES (Autopilot's posts). */
  minGood?: number;
  /** The clock (ms); tests set it. Defaults to Date.now. */
  now?: () => number;
}
/** `notes`: plain run events (meanings fixed, skips held back) the engine logs. */
type Base = { usage: Usage; added: string[]; skipped: { name: string; why: string }[]; notes?: string[] };
export type NamesOutcome = Base & (
  | { kind: "ok"; nameIds: string[]; style: NameStyle }
  | { kind: "hold"; why: string }
  | { kind: "retry"; error: string }
  | { kind: "stop"; error: string }
);

export async function pickNames(d: NamesDeps, item: Pick<AutopilotItemRow, "gender" | "letter" | "name_theme" | "name_count"> & { style: NameStyle }, hint: string | null, deadline?: number): Promise<NamesOutcome> {
  const notes: string[] = [];
  const base: Base = { usage: { input: 0, output: 0 }, added: [], skipped: [], notes };
  // Neither a letter nor a theme (only a Name Reel asks that way): any good name fits.
  const target: NameTarget = item.letter ? { kind: "letter", letter: item.letter }
    : item.name_theme ? { kind: "theme", title: item.name_theme, hint } : { kind: "any" };
  const label = item.letter ? ` for letter ${item.letter}` : item.name_theme ? ` for "${item.name_theme}"` : "";
  const all = await d.repo.allNames();
  const sameKind = all.filter((n) => n.gender === item.gender && n.style === item.style && (!item.letter || startsWith(n.name, item.letter)));
  const good: { id: string; name: string; appeal: number }[] = [];
  const judge = async (names: Simple[]) => {
    const r = await d.judge({ gender: item.gender, target, names });
    base.usage.input += r.usage.input;
    base.usage.output += r.usage.output;
    return r;
  };
  const failed = (r: { error: string; stop: boolean }): NamesOutcome => (r.stop ? { ...base, kind: "stop", error: r.error } : { ...base, kind: "retry", error: r.error });

  // 1. The saved names: one batch (a random sample when there are more), to stay inside the tick's time.
  const isStock = d.isStock ?? ((n: StockName) => n.status === "available");
  let stock = sameKind.filter(isStock);
  if (stock.length > STOCK_JUDGE_MAX) stock = shuffle(stock, d.rng).slice(0, STOCK_JUDGE_MAX);
  if (stock.length) {
    const r = await judge(stock.map((n) => ({ name: n.name, meaning: n.meaning })));
    if (!r.ok) return failed(r);
    const toSkip: { id: string; name: string; why: string }[] = [];
    for (const [k, v] of r.data.entries()) {
      const n = stock[k];
      if (!v.good) {
        // A name the owner brought back after Autopilot skipped it (it keeps its note) is never skipped again; like a
        // name that does not fit, it is simply not used.
        if (v.reason !== "not judged" && !n.autopilot_note) toSkip.push({ id: n.id, name: n.name, why: v.reason || "not a good pick" });
        continue;
      }
      if (!v.fits) continue;
      if (v.meaning_wrong && v.meaning && v.meaning !== n.meaning) {
        await d.repo.setMeaning(n.id, v.meaning);
        notes.push(`Meaning fixed for ${n.name}: ${n.meaning} → ${v.meaning}`);
      }
      good.push({ id: n.id, name: n.name, appeal: v.appeal });
    }
    // Too many at once looks like a bad check, not a bad list: the names are only left unused, for the owner to look at.
    if (toSkip.length > stock.length * MAX_SKIP_SHARE) {
      const listed = toSkip.slice(0, LEFT_ALONE_LISTED).map((s) => s.name).join(", ");
      const more = toSkip.length > LEFT_ALONE_LISTED ? ` and ${toSkip.length - LEFT_ALONE_LISTED} more` : "";
      notes.push(`Autopilot left ${toSkip.length} names alone that it would have skipped: please look at them (${listed}${more}).`);
    } else {
      for (const s of toSkip) {
        await d.repo.skipName(s.id, `Skipped by Autopilot: ${s.why}`);
        base.skipped.push({ name: s.name, why: s.why });
      }
    }
  }

  // 2. More from the AI while short, checked the same way.
  const known = new Set(all.map((n) => n.name.toLowerCase()));
  let lastError: string | null = null;
  let outOfTime = false;
  for (let round = 0; round < EXTRA_ROUNDS && good.length < item.name_count; round++) {
    if (deadline !== undefined && deadline - (d.now ?? Date.now)() < ROUND_NEEDS_MS) { outOfTime = true; break; }
    const s = await d.suggest({
      gender: item.gender, style: item.style, target, want: item.name_count - good.length + ASK_EXTRA,
      allNames: [...all.map((n) => n.name), ...base.added], existing: [...sameKind.map((n) => n.name), ...base.added],
    });
    if (!s.ok) { lastError = s.error; continue; }
    const fresh = s.names.filter((n) => !known.has(n.name.toLowerCase()));
    if (!fresh.length) continue;
    const r = await judge(fresh);
    if (!r.ok) return failed(r);
    const keep = fresh.flatMap((n, k) => (r.data[k].good && r.data[k].fits ? [{ name: n.name, meaning: r.data[k].meaning || n.meaning, gender: item.gender, style: item.style, appeal: r.data[k].appeal }] : []));
    for (const n of fresh) known.add(n.name.toLowerCase());
    const appealOf = new Map(keep.map((k) => [k.name.toLowerCase(), k.appeal]));
    for (const saved of await d.repo.addNames(keep)) {
      good.push({ ...saved, appeal: appealOf.get(saved.name.toLowerCase()) ?? 0 });
      base.added.push(saved.name);
    }
  }

  // A random order of the good names (shuffle() returns a new array, `good` is not mutated); two-word names never repeat a word.
  const pool = item.style === "two-word" ? noRepeatedWords(shuffle(good, d.rng), Infinity) : shuffle(good, d.rng);
  // Autopilot passes no `minGood`; a reel swapping one name needs only one.
  const need = d.minGood ?? MIN_GOOD_NAMES;
  if (pool.length < need) {
    // A failed suggestion round is a temporary outage, not the owner's problem: try again later.
    if (outOfTime) return { ...base, kind: "retry", error: "Ran out of time picking names; trying again." };
    if (lastError) return { ...base, kind: "retry", error: lastError };
    return { ...base, kind: "hold", why: `Only ${pool.length} good ${item.gender} names${label} (${need} needed). Add names, then make this post on Today.` };
  }
  // Its best 3 by appeal first.
  return { ...base, kind: "ok", style: item.style, nameIds: bestFirst(pool.slice(0, item.name_count)).map((g) => g.id) };
}
