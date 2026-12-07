import { TEXT_POSITIONS, type Gender, type SettingsRow } from "@/lib/db/types";
import { NAME_RE, normalizeQuotes } from "@/lib/names/bulk-paste";
import { isFontId } from "@/lib/fonts/catalog";
import { SIZE_RANGES } from "@/lib/text/layout";
import { fontsOf } from "@/lib/fonts/post-fonts";
import { ALWAYS_MAX, POOL_MAX, POOL_MIN, validateTagList } from "@/lib/captions/hashtags";
import { validateCtaMessages } from "@/lib/cta/messages";
import { isReelNameCount, REEL_NAMES_MAX, REEL_NAMES_MIN, VOICE_ID_RE } from "@/lib/name-reels/plan";

export interface ThemeInput { title: string; gender: Gender; backdrop: string; outfit: string; props: string; lighting: string; palette: string }
/** The card text settings (columns added by migration 002). */
export type TextSettings = Pick<SettingsRow, "title_font" | "meaning_font" | "mark_font" | "title_size" | "meaning_size" | "mark_size" | "text_position">;
export const TEXT_SETTING_KEYS = ["title_font", "meaning_font", "mark_font", "title_size", "meaning_size", "mark_size", "text_position"] as const satisfies readonly (keyof TextSettings)[];
export interface SettingsInput extends TextSettings { caption_template: string;
  /** The old single hashtags field (kept for older callers; the form sends the 009 fields instead). */
  hashtags?: string; handle: string; min_images: number; max_images: number; sound_on: boolean; caption_ai: boolean;
  /** Captions (migration 009): the tags on every post and the rotated pool. Optional: only sent once the database has them. */
  hashtags_always?: string; hashtag_pool?: string;
  /** Closing card (migration 010): on/off and its messages, one per line. Optional: only sent once the database has them. */
  cta_enabled?: boolean; cta_messages?: string;
  /** Front card (migration 023): on/off. Optional: only sent once the database has it. */
  cover_enabled?: boolean;
  /** Name Reels (migration 026): the ElevenLabs voice ID (blank clears it). Optional: only sent once the database has it. */
  elevenlabs_voice_id?: string | null;
  /** Name Reels (migration 027): names per reel, 15 to 30, or null = Random. Optional: only sent once the database has it. */
  reel_name_count?: number | null }

/** Why an ElevenLabs voice ID can't be saved, or null (blank is fine: it clears the voice). */
export function voiceIdProblem(id: string | null | undefined): string | null {
  const t = (id ?? "").trim();
  if (!t) return null;
  return VOICE_ID_RE.test(t) ? null : "The voice ID is 10 to 40 letters and numbers, with no spaces.";
}

const SIZE_LABEL = { title: "Name", meaning: "Meaning", mark: "Watermark" } as const;

/** Card text settings: catalog fonts, whole-number sizes in their ranges, a known position. */
export function validateTextSettings(t: TextSettings): string | null {
  for (const k of ["title_font", "meaning_font", "mark_font"] as const) {
    if (!isFontId(t[k])) return "Pick a font from the list.";
  }
  for (const key of ["title", "meaning", "mark"] as const) {
    const v = t[`${key}_size`];
    const r = SIZE_RANGES[key];
    if (!Number.isInteger(v) || v < r.min || v > r.max) return `${SIZE_LABEL[key]} size must be ${r.min} to ${r.max} px.`;
  }
  if (!(TEXT_POSITIONS as readonly string[]).includes(t.text_position)) return "Pick a text position.";
  return null;
}

export function validateName(name: string, meaning: string): string | null {
  const n = normalizeQuotes(name).replace(/\s+/g, " ").trim();
  if (!n) return "Type a name.";
  if (n.length > 40) return "Names can be at most 40 characters.";
  if (!NAME_RE.test(n)) return "Names can only have letters, spaces, hyphens and apostrophes.";
  const m = meaning.trim();
  if (!m) return "Type the meaning.";
  if (m.length > 80) return "Meanings can be at most 80 characters.";
  return null;
}

export function validateTheme(t: ThemeInput): string | null {
  for (const k of ["title", "backdrop", "outfit", "props", "lighting", "palette"] as const) {
    if (!t[k] || !t[k].trim()) return `Fill in ${k}.`;
  }
  if (t.title.trim().length > 60) return "Theme titles can be at most 60 characters.";
  if (t.gender !== "boy" && t.gender !== "girl") return "Pick Boy or Girl.";
  return null;
}

export function validateSettings(s: SettingsInput): string | null {
  if (!s.caption_template.trim()) return "The caption template cannot be empty.";
  if (!s.handle.trim()) return "The handle cannot be empty.";
  if (s.handle.length > 40) return "The handle can be at most 40 characters.";
  if (!Number.isInteger(s.min_images) || !Number.isInteger(s.max_images) || s.min_images < 1 || s.max_images > 30) return "Card counts must be 1 to 30.";
  if (s.min_images > s.max_images) return "The min card count cannot be above the max.";
  if (s.hashtags_always !== undefined) {
    const bad = typeof s.hashtags_always === "string" ? validateTagList(s.hashtags_always, "Always", 0, ALWAYS_MAX) : "Bad hashtags.";
    if (bad) return bad;
  }
  if (s.hashtag_pool !== undefined) {
    const bad = typeof s.hashtag_pool === "string" ? validateTagList(s.hashtag_pool, "Pool", POOL_MIN, POOL_MAX) : "Bad hashtags.";
    if (bad) return bad;
  }
  if (s.cta_enabled !== undefined && typeof s.cta_enabled !== "boolean") return "Turn the closing card on or off.";
  if (s.cover_enabled !== undefined && typeof s.cover_enabled !== "boolean") return "Turn the front card on or off.";
  if (s.elevenlabs_voice_id !== undefined && s.elevenlabs_voice_id !== null) {
    const bad = typeof s.elevenlabs_voice_id === "string" ? voiceIdProblem(s.elevenlabs_voice_id) : "Bad voice ID.";
    if (bad) return bad;
  }
  if (s.reel_name_count !== undefined && s.reel_name_count !== null && !isReelNameCount(s.reel_name_count)) {
    return `Pick ${REEL_NAMES_MIN} to ${REEL_NAMES_MAX} names per reel, or Random.`;
  }
  if (s.cta_messages !== undefined) {
    const bad = typeof s.cta_messages === "string" ? validateCtaMessages(s.cta_messages) : "Bad closing card messages.";
    if (bad) return bad;
  }
  // Fonts are not edited in Settings any more (picked per post on Today, never written by a
  // Settings save), so a stale/unknown font id must not block Save: normalise, don't reject.
  return validateTextSettings({ ...s, ...fontsOf(s) });
}
