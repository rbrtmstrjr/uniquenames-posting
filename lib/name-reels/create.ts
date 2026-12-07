import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Gender, NameStyle, SettingsRow, ThemeRow } from "@/lib/db/types";
import { generateLockReason } from "@/lib/actions/generate-guard";
import { UUID_RE } from "@/lib/actions/helpers";
import { fail, type ActionResult } from "@/lib/actions/result";
import { pickNames } from "@/lib/autopilot/names-step";
import { isAgeChoice, nextTheme, type AgeChoice } from "@/lib/planner";
import { activePack } from "@/packs";
import { isLetter } from "@/lib/series/letter";
import { reelCaption } from "./caption";
import { reelNamesDeps } from "./names";
import { joinLines, NO_VOICE, REEL_NAMES_MIN, reelNameCount, spokenFor, type ReelSlidePlan } from "./plan";
import { reelPrompts } from "./prompts";

export interface CreateReelInput {
  gender: Gender; style: NameStyle;
  /** Every name starts with it (exactly one of letter / nameTheme, or neither). */
  letter?: string | null;
  nameTheme?: string | null;
  /** The photoshoot theme (default: the next unused one; a reel never marks it used). */
  themeId?: string;
  subjectAge?: AgeChoice;
  /** One id per press of the button: it becomes the reel's id, so a repeated request makes no second reel. */
  requestId: string;
}

/** How long the names step may run (suggestions and checks take minutes; the action has up to 300 s). */
export const NAMES_DEADLINE_MS = 240_000;
export { NO_VOICE };
const NAME_THEME_MAX = 80;

/** The names step's hold text, worded for a reel (it is written for a post). */
export const reelHold = (why: string) => why.replace(/ Add names, then make this post on Today\.$/, " Add names on the Names page, then try again.");

const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(Math.random() * xs.length)];

/**
 * Make a reel: pick its names (as many as Settings > Reels says, or 15 to 30 at random), plan its slides (the names + 2),
 * save them for the PC, take the names, write the caption.
 */
export async function createReelCore(sb: SupabaseClient, input: CreateReelInput): Promise<ActionResult<{ reelId: string }>> {
  const letter = input.letter ? input.letter : null;
  const nameTheme = input.nameTheme?.replace(/\s+/g, " ").trim() || null;
  if (input.gender !== "boy" && input.gender !== "girl") return fail("Pick Boy or Girl.");
  if (input.style !== "single" && input.style !== "two-word") return fail("Pick a name style.");
  if (letter && nameTheme) return fail("Pick a letter or a name theme, not both.");
  if (letter && !isLetter(letter)) return fail("Pick a letter A to Z.");
  if (nameTheme && nameTheme.length > NAME_THEME_MAX) return fail(`A name theme can be at most ${NAME_THEME_MAX} letters.`);
  if (input.themeId !== undefined && !UUID_RE.test(input.themeId)) return fail("Pick a valid theme.");
  if (input.subjectAge !== undefined && !isAgeChoice(input.subjectAge)) return fail("Pick a child age: Random, Newborn or 1 to 7 years.");
  const age: AgeChoice = input.subjectAge ?? "random";
  // The request id is the reel's id (a repeated press makes no second reel); anything else gets a new id.
  const reelId = UUID_RE.test(input.requestId ?? "") ? input.requestId : crypto.randomUUID();

  // The same button press twice: the reel is already there.
  const { data: already } = await sb.from("name_reels").select("id").eq("id", reelId).maybeSingle();
  if (already) return { ok: true, reelId };

  const lock = await generateLockReason(sb);
  if (lock) return fail(lock);
  const { data: settingsRow, error: settingsError } = await sb.from("settings").select("*").eq("id", 1).single();
  if (settingsError || !settingsRow) return fail("Could not read your settings. Try again in a moment.");
  const settings = settingsRow as SettingsRow;
  const voiceId = settings.elevenlabs_voice_id?.trim();
  if (!voiceId) return fail(NO_VOICE);
  // Before 027 runs the setting is absent and a slide position can be at most 20: such a reel gets the fewest names.
  const count = settings.reel_name_count === undefined ? REEL_NAMES_MIN : reelNameCount(settings.reel_name_count);

  // 1. The names.
  const picked = await pickNames(
    reelNamesDeps(sb, { gender: input.gender, style: input.style, minGood: count }),
    { gender: input.gender, style: input.style, letter, name_theme: nameTheme, name_count: count },
    null, Date.now() + NAMES_DEADLINE_MS,
  );
  if (picked.kind === "hold") return fail(reelHold(picked.why));
  if (picked.kind !== "ok") return fail(picked.error);
  const { data: nameRows, error: nameError } = await sb.from("names").select("id, name, meaning").in("id", picked.nameIds);
  if (nameError) return fail(`Could not read the names: ${nameError.message}`);
  const byId = new Map(((nameRows ?? []) as { id: string; name: string; meaning: string }[]).map((n) => [n.id, n]));
  const names = picked.nameIds.flatMap((id) => byId.get(id) ?? []);
  if (names.length !== count) return fail("Some of the picked names are gone. Try again.");

  // 2. The photoshoot theme: chosen, or the next unused one. A reel never marks it used.
  const { data: themeRows, error: themeError } = await sb.from("themes").select("*").eq("gender", input.gender);
  if (themeError) return fail(`Could not read the themes: ${themeError.message}`);
  const themes = (themeRows ?? []) as ThemeRow[];
  const theme = input.themeId ? themes.find((t) => t.id === input.themeId) : nextTheme(themes.filter((t) => t.status === "available"), input.gender);
  if (!theme) return fail(input.themeId ? `That theme is not available for a ${input.gender} reel. Pick another theme.` : `No unused ${input.gender} theme is left. Add a theme on the Themes page.`);

  // 3. The reel and its slides (the names + 2).
  const reels = activePack().reels;
  const title = reels.hookTitle({ gender: input.gender, letter, nameTheme }).slice(0, 120);
  // The hook and closing slides show two lines (big, then small; the PC draws them from the slide's name and meaning)
  // and say them as one line.
  const hook = reels.hookLines({ gender: input.gender, letter, nameTheme });
  const closing = pick(reels.follows);
  const follow = joinLines(closing).slice(0, 120);
  const photos = reelPrompts(theme, input.gender, age, count, reelId);
  const plan: ReelSlidePlan[] = photos.map((p) => {
    const n = p.kind === "name" ? names[p.position - 1] : null;
    const lines = p.kind === "hook" ? hook : p.kind === "closing" ? closing : null;
    return {
      ...p, name_id: n?.id ?? null, name: n?.name ?? lines?.main ?? null, meaning: n?.meaning ?? lines?.second ?? null,
      spoken: spokenFor(p.kind, { title: joinLines(hook), follow, name: n?.name }, reels),
    };
  });
  const { error: reelError } = await sb.from("name_reels").insert({
    id: reelId, gender: input.gender, style: input.style, letter, name_theme: nameTheme, title, follow_line: follow,
    theme_id: theme.id, subject_age: age, voice_id: voiceId, status: "making",
    // Held as claimed until its slides and names are in place, so the PC cannot start on a reel with no slides.
    claimed_at: new Date().toISOString(),
  });
  if (reelError) {
    if (reelError.code === "23505") return { ok: true, reelId };
    return fail(`Could not save the reel: ${reelError.message}`);
  }
  const undo = async () => { await sb.from("name_reels").delete().eq("id", reelId); };
  const { error: slidesError } = await sb.from("name_reel_slides").insert(plan.map((s) => ({
    reel_id: reelId, position: s.position, kind: s.kind, name_id: s.name_id, name: s.name, meaning: s.meaning, say_as: null,
    spoken: s.spoken, prompt: s.prompt, seed: s.seed, shot: s.shot,
  })));
  if (slidesError) {
    await undo();
    return fail(`Could not save the reel's slides: ${slidesError.message}`);
  }

  // 4. Take the names. The guard keeps a name from landing in two reels; if one was lost, the reel is dropped (its slides
  // go with it and the names it did take are free again).
  const { data: taken, error: takeError } = await sb.from("names").update({ name_reel_id: reelId }).in("id", names.map((n) => n.id)).is("name_reel_id", null).select("id");
  if (takeError) {
    await undo();
    return fail(`Could not save the reel's names: ${takeError.message}`);
  }
  if ((taken?.length ?? 0) < count) {
    await undo();
    return fail("Some names were just used in another reel. Try again.");
  }

  // The reel is whole: let the PC take it.
  const { error: releaseError } = await sb.from("name_reels").update({ claimed_at: null }).eq("id", reelId);
  if (releaseError) console.error("createReelCore: could not release the new reel", releaseError.message);

  // 5. The caption (best effort: a failed save leaves the reel without one, and Rewrite makes it).
  const caption = await reelCaption(sb, { gender: input.gender, style: input.style, letter, name_theme: nameTheme, theme_id: theme.id, title },
    names.map((n) => ({ name: n.name, meaning: n.meaning })), { settings, theme });
  const { error: captionError } = await sb.from("name_reels").update({ caption: caption.caption, caption_style: caption.caption_style, hashtag_set: caption.hashtag_set }).eq("id", reelId);
  if (captionError) console.error("createReelCore: could not save the caption", captionError.message);
  return { ok: true, reelId };
}
