import { createClient } from "@/lib/supabase/server";
import type { NameReelRow, NameReelSlideRow, SettingsRow, ThemeRow } from "@/lib/db/types";
import type { ListSlide } from "@/lib/name-reels/progress";
import { isReelNameCount, REEL_NAMES_MIN } from "@/lib/name-reels/plan";

/** The newest 60 reels (the Reels page). */
export async function listReels(): Promise<NameReelRow[]> {
  const sb = await createClient();
  const { data } = await sb.from("name_reels").select("*").order("created_at", { ascending: false }).limit(60);
  return (data ?? []) as NameReelRow[];
}

/** PostgREST hands out at most this many rows per read. */
const PAGE = 1000;

/**
 * The newest reels with their slides' progress columns (the Reels page). Read in pages: a reel has up to 32 slides, so
 * 60 reels can pass the 1000 rows one read returns.
 */
export async function listReelItems(): Promise<{ reels: NameReelRow[]; slides: ListSlide[] }> {
  const reels = await listReels();
  if (!reels.length) return { reels, slides: [] };
  const sb = await createClient();
  const slides: ListSlide[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data } = await sb.from("name_reel_slides").select("id, reel_id, position, photo_path, voice_path")
      .in("reel_id", reels.map((r) => r.id)).order("id").range(from, from + PAGE - 1);
    const rows = (data ?? []) as ListSlide[];
    slides.push(...rows);
    if (rows.length < PAGE) return { reels, slides };
  }
}

/** One reel with its slides in order, or null. */
export async function getReel(id: string): Promise<{ reel: NameReelRow; slides: NameReelSlideRow[] } | null> {
  const sb = await createClient();
  const { data: reel } = await sb.from("name_reels").select("*").eq("id", id).maybeSingle();
  if (!reel) return null;
  const { data: slides } = await sb.from("name_reel_slides").select("*").eq("reel_id", id).order("position");
  return { reel: reel as NameReelRow, slides: (slides ?? []) as NameReelSlideRow[] };
}

/**
 * What the New reel form needs: the unused themes (next first), the name themes text, whether a voice is saved, and the
 * names per reel from Settings > Reels (null = Random, 15 to 30).
 */
export async function getNewReelData(): Promise<{ themes: ThemeRow[]; nameThemes: string | undefined; hasVoice: boolean; nameCount: number | null }> {
  const sb = await createClient();
  const [{ data: settings }, { data: themes }] = await Promise.all([
    sb.from("settings").select("*").eq("id", 1).single(),
    sb.from("themes").select("*").eq("status", "available").order("sort_order").order("title"),
  ]);
  const row = settings as SettingsRow | null;
  const saved = row?.reel_name_count;
  return {
    themes: (themes ?? []) as ThemeRow[], nameThemes: row?.autopilot_name_themes, hasVoice: !!row?.elevenlabs_voice_id?.trim(),
    // Before 027 runs the setting is absent and a reel gets the fewest names.
    nameCount: saved === undefined ? REEL_NAMES_MIN : isReelNameCount(saved) ? saved : null,
  };
}
