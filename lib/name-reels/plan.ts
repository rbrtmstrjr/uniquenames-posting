// Name Reels: the slide plan (pure and client-safe: no server imports; the types come from packs/types only).
// A reel has 10 slides: the hook (0), the 8 names (1-8) and the closing "follow" slide (9).
import type { PackReels } from "@/packs/types";

/** Names in one reel. */
export const REEL_NAMES = 8;
/** Slides in one reel: the hook, the names and the closing slide. */
export const REEL_SLIDES = REEL_NAMES + 2;
/** What the worker asks the photo model for instead of the square frame of a card. */
// The same words as TALL in worker/reel_video.py: the text sits near the top of a reel, so the child goes low.
export const VERTICAL =
  "Composition: tall vertical 9:16 frame, the subject in the lower half of the frame, the top third of the frame is empty backdrop";
const SQUARE = "Composition: square frame";

export type ReelSlideKind = "hook" | "name" | "closing";

export interface ReelSlidePlan {
  position: number; kind: ReelSlideKind; name_id: string | null; name: string | null; meaning: string | null;
  spoken: string; prompt: string; seed: number; shot: string | null;
}

/** What the form says when no ElevenLabs voice is saved (also used by the create action). */
export const NO_VOICE = "Pick a voice in Settings > Reels first.";

/** The ElevenLabs voice ID the owner may save (the database checks the same). */
export const VOICE_ID_RE = /^[A-Za-z0-9]{10,40}$/;

/** The longest spoken line the database takes (name_reel_slides.spoken). */
export const SPOKEN_MAX = 200;

/**
 * The line a slide says aloud. The hook says the title, a name slide says "Name. It means ...", the closing slide says a
 * follow line. `sayAs` (how to pronounce the name) replaces the name in the spoken line only: the screen keeps the real
 * spelling, the meaning is never changed.
 */
export function spokenFor(
  kind: ReelSlideKind,
  o: { title?: string; name?: string; meaning?: string; sayAs?: string | null; follow?: string },
  reels: PackReels,
): string {
  const line = kind === "hook" ? o.title ?? ""
    : kind === "closing" ? o.follow ?? ""
      : reels.nameLine(o.sayAs?.trim() || o.name?.trim() || "", o.meaning ?? "");
  return line.replace(/\s+/g, " ").trim().slice(0, SPOKEN_MAX);
}

/** A card's photo prompt asked for a tall 9:16 frame instead of a square one. Throws when the prompt has no square frame. */
export function toVertical(prompt: string): string {
  if (!prompt.includes(SQUARE)) throw new Error("This photo prompt has no square frame to make vertical.");
  return prompt.split(SQUARE).join(VERTICAL);
}

/** The pronunciation spelling the owner may type: 1 to 60 letters, spaces, hyphens and apostrophes. Null = fine. */
export function sayAsProblem(sayAs: string): string | null {
  const t = sayAs.trim();
  if (t.length < 1 || t.length > 60) return "Type how to say the name in 1 to 60 letters.";
  if (!/^[\p{L}\p{M}][\p{L}\p{M}\s'’-]*$/u.test(t)) return "Use only letters, spaces, hyphens and apostrophes.";
  return null;
}
