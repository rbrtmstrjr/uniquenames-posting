// Name Reels: the slide plan (pure and client-safe: no server imports; the types come from packs/types only).
// A reel of n names has n + 2 slides: the hook (0), the names (1-n) and the closing "follow" slide (n + 1).
import type { PackReels } from "@/packs/types";

/** The fewest and the most names in one reel (Settings > Reels, migration 027; the database checks the same). */
export const REEL_NAMES_MIN = 15;
export const REEL_NAMES_MAX = 30;

/** A slide's two text lines as one spoken or stored line: "Biblical names for your baby boy" ('S' is said as S). */
export const joinLines = (l: { main: string; second: string }) =>
  `${l.main} ${l.second}`.replace(/'([A-Z])'/g, "$1").replace(/\s+/g, " ").trim();

/** A count Settings > Reels may save: a whole number from REEL_NAMES_MIN to REEL_NAMES_MAX. */
export const isReelNameCount = (n: unknown): n is number =>
  typeof n === "number" && Number.isInteger(n) && n >= REEL_NAMES_MIN && n <= REEL_NAMES_MAX;

/** How many names a new reel gets: the count saved in Settings > Reels, or (Random / none saved) 15 to 30 at random. */
export function reelNameCount(saved: number | null | undefined, rng: () => number = Math.random): number {
  if (isReelNameCount(saved)) return saved;
  return REEL_NAMES_MIN + Math.min(REEL_NAMES_MAX - REEL_NAMES_MIN, Math.floor(rng() * (REEL_NAMES_MAX - REEL_NAMES_MIN + 1)));
}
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
 * The line a slide says aloud. The hook says the title, a name slide says just the name (its meaning is shown on screen
 * only, so 30 names fit Facebook's 90 seconds), the closing slide says a follow line. `sayAs` (how to pronounce the
 * name) replaces the name in the spoken line only: the screen keeps the real spelling.
 */
export function spokenFor(
  kind: ReelSlideKind,
  o: { title?: string; name?: string; sayAs?: string | null; follow?: string },
  reels: PackReels,
): string {
  const line = kind === "hook" ? o.title ?? ""
    : kind === "closing" ? o.follow ?? ""
      : reels.nameLine(o.sayAs?.trim() || o.name?.trim() || "");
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
