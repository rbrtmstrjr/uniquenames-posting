"use server";
import { revalidatePath } from "next/cache";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/server";
import { TEXT_SETTINGS_DEFAULTS } from "@/lib/db/types";
import { TEXT_SETTING_KEYS, validateSettings, type SettingsInput } from "./validate";
import { fail, requireOwner, type ActionResult } from "./result";
import { FONT_KEYS } from "@/lib/fonts/post-fonts";
import { parseTags } from "@/lib/captions/hashtags";
import { parseCtaMessages } from "@/lib/cta/messages";

/** The settings columns added by migration 002; a database without them refuses an update naming them. */
const V2_COLUMNS = ["caption_ai", ...TEXT_SETTING_KEYS] as const;
/** The hashtag fields (migration 009). */
const V9_COLUMNS = ["hashtags_always", "hashtag_pool"] as const;
/** The closing card fields (migration 010). */
const V10_COLUMNS = ["cta_enabled", "cta_messages"] as const;
/** The front card switch (migration 023). */
const V23_COLUMN = "cover_enabled";
/** The Name Reels voice (migration 026). */
const V26_COLUMN = "elevenlabs_voice_id";
/** Names per reel (migration 027). */
const V27_COLUMN = "reel_name_count";
const SAVED_TEXT_KEYS = TEXT_SETTING_KEYS.filter((k) => !(FONT_KEYS as readonly string[]).includes(k));
const NEEDS_MIGRATION = (what: string) =>
  `Saved, except ${what}: the database needs the v2 update first (run supabase/migrations/002_v2.sql). The defaults stay in use until then.`;

export async function saveSettingsAction(s: SettingsInput): Promise<ActionResult> {
  await requireOwner();
  const bad = validateSettings(s);
  if (bad) return fail(bad);
  const sb = await createClient();
  const base = {
    caption_template: s.caption_template.trim(), handle: s.handle.trim(),
    min_images: s.min_images, max_images: s.max_images, sound_on: s.sound_on,
    // The old single field: only an older caller still sends it.
    ...(s.hashtags === undefined ? {} : { hashtags: s.hashtags.trim() }),
  };
  // Fonts are chosen per post on Today, which saves them here as the "last used" fonts: a
  // Settings save never writes them (a stale Settings tab would undo Today's choice).
  const text = Object.fromEntries(SAVED_TEXT_KEYS.map((k) => [k, s[k]]));
  const v2: Record<string, unknown> = { ...text, caption_ai: s.caption_ai !== false };
  // Hashtags (migration 009), saved tidy: lower case, one # each, one space apart, no repeats.
  const v9: Record<string, unknown> = Object.fromEntries(V9_COLUMNS.filter((k) => s[k] !== undefined).map((k) => [k, parseTags(s[k]).join(" ")]));
  // Closing card (migration 010): the messages saved tidy, one per line, no blanks or repeats.
  const v10: Record<string, unknown> = {
    ...(s.cta_enabled === undefined ? {} : { cta_enabled: s.cta_enabled }),
    ...(s.cta_messages === undefined ? {} : { cta_messages: parseCtaMessages(s.cta_messages).join("\n") }),
  };
  // Front card (migration 023): only when the form has it.
  const v23: Record<string, unknown> = s.cover_enabled === undefined ? {} : { [V23_COLUMN]: s.cover_enabled };
  // Name Reels voice (migration 026): only when the form has it; blank clears it.
  const v26: Record<string, unknown> = s.elevenlabs_voice_id === undefined ? {} : { [V26_COLUMN]: s.elevenlabs_voice_id?.trim() || null };
  // Names per reel (migration 027): only when the form has it; null = Random.
  const v27: Record<string, unknown> = s.reel_name_count === undefined ? {} : { [V27_COLUMN]: s.reel_name_count };
  let v2Missing = false, v9Missing = false, v10Missing = false, v23Missing = false, v26Missing = false, v27Missing = false;
  for (;;) {
    const { error } = await sb.from("settings").update({ ...base, ...(v2Missing ? {} : v2), ...(v9Missing ? {} : v9), ...(v10Missing ? {} : v10), ...(v23Missing ? {} : v23), ...(v26Missing ? {} : v26), ...(v27Missing ? {} : v27) }).eq("id", 1);
    if (!error) break;
    // A database without the 002 / 009 / 010 / 023 / 026 / 027 columns refuses an update naming them: drop that group
    // and save everything else so the owner's other changes are not lost, then say what did not stick.
    const missing = error.code === "PGRST204" || /schema cache/i.test(error.message);
    if (missing && !v27Missing && V27_COLUMN in v27 && error.message.includes(V27_COLUMN)) { v27Missing = true; continue; }
    if (missing && !v26Missing && V26_COLUMN in v26 && error.message.includes(V26_COLUMN)) { v26Missing = true; continue; }
    if (missing && !v23Missing && V23_COLUMN in v23 && error.message.includes(V23_COLUMN)) { v23Missing = true; continue; }
    if (missing && !v10Missing && V10_COLUMNS.some((c) => c in v10 && error.message.includes(c))) { v10Missing = true; continue; }
    if (missing && !v9Missing && V9_COLUMNS.some((c) => c in v9 && error.message.includes(c))) { v9Missing = true; continue; }
    if (missing && !v2Missing && V2_COLUMNS.some((c) => error.message.includes(c))) { v2Missing = true; continue; }
    return fail(error.message);
  }
  if (!v26Missing && V26_COLUMN in v26) await clearOtherVoiceSampleError(sb, v26[V26_COLUMN] as string | null);
  revalidatePath("/", "layout");
  const notes: string[] = [];
  if (v2Missing) {
    const lost = [
      s.caption_ai === false && "\"Write captions with AI\"",
      SAVED_TEXT_KEYS.some((k) => s[k] !== TEXT_SETTINGS_DEFAULTS[k]) && "the card text settings",
    ].filter(Boolean);
    if (lost.length) notes.push(NEEDS_MIGRATION(lost.join(" and ")));
  }
  if (v9Missing)
    notes.push("Saved, except the hashtags: the database needs the captions update first (run supabase/migrations/009_captions.sql).");
  if (v10Missing)
    notes.push("Saved, except the closing card: the database needs the closing card update first (run supabase/migrations/010_cta_card.sql).");
  if (v23Missing)
    notes.push("Saved, except the front card switch: the database needs the front card update first (run supabase/migrations/023_front_card.sql).");
  if (v26Missing)
    notes.push("Saved, except the Reels voice: the database needs the Name Reels update first (run supabase/migrations/026_name_reels.sql).");
  if (v27Missing)
    notes.push("Saved, except the names per reel: the database needs the reel names update first (run supabase/migrations/027_reel_name_count.sql).");
  return notes.length ? fail(notes.join(" ")) : { ok: true };
}

/**
 * A new voice starts clean: a voice sample the PC could not make for another voice loses its error and its mark, so the
 * PC makes the sample for the voice saved now. A failed sample for the voice saved now keeps its error (Try again).
 * Best effort: the settings are saved already.
 */
async function clearOtherVoiceSampleError(sb: SupabaseClient, voice: string | null): Promise<void> {
  let q = sb.from("settings").update({ voice_sample_error: null, voice_sample_voice_id: null }).eq("id", 1).not("voice_sample_error", "is", null);
  if (voice) q = q.neq("voice_sample_voice_id", voice);
  const { error } = await q;
  if (error) console.error("saveSettingsAction: could not clear the old voice sample error", error.message);
}

/** Settings > Reels, Try again after the PC could not make the voice sample: its mark is cleared, so the PC makes it again. */
export async function retryVoiceSampleAction(): Promise<ActionResult> {
  await requireOwner();
  const sb = await createClient();
  const { error } = await sb.from("settings").update({ voice_sample_voice_id: null, voice_sample_error: null, voice_sample_claimed_at: null }).eq("id", 1);
  if (error) return fail(error.message);
  revalidatePath("/settings");
  return { ok: true };
}
