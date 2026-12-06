import { createClient } from "@/lib/supabase/server";
import type { NameReelRow, NameReelSlideRow, SettingsRow, ThemeRow } from "@/lib/db/types";
import type { ListSlide } from "@/lib/name-reels/progress";

/** The newest 60 reels (the Reels page). */
export async function listReels(): Promise<NameReelRow[]> {
  const sb = await createClient();
  const { data } = await sb.from("name_reels").select("*").order("created_at", { ascending: false }).limit(60);
  return (data ?? []) as NameReelRow[];
}

/** The newest reels with their slides' progress columns (the Reels page). */
export async function listReelItems(): Promise<{ reels: NameReelRow[]; slides: ListSlide[] }> {
  const reels = await listReels();
  if (!reels.length) return { reels, slides: [] };
  const sb = await createClient();
  const { data } = await sb.from("name_reel_slides").select("id, reel_id, position, photo_path, voice_path").in("reel_id", reels.map((r) => r.id));
  return { reels, slides: (data ?? []) as ListSlide[] };
}

/** One reel with its slides in order, or null. */
export async function getReel(id: string): Promise<{ reel: NameReelRow; slides: NameReelSlideRow[] } | null> {
  const sb = await createClient();
  const { data: reel } = await sb.from("name_reels").select("*").eq("id", id).maybeSingle();
  if (!reel) return null;
  const { data: slides } = await sb.from("name_reel_slides").select("*").eq("reel_id", id).order("position");
  return { reel: reel as NameReelRow, slides: (slides ?? []) as NameReelSlideRow[] };
}

/** What the New reel form needs: the unused themes (next first), the name themes text, and whether a voice is saved. */
export async function getNewReelData(): Promise<{ themes: ThemeRow[]; nameThemes: string | undefined; hasVoice: boolean }> {
  const sb = await createClient();
  const [{ data: settings }, { data: themes }] = await Promise.all([
    sb.from("settings").select("*").eq("id", 1).single(),
    sb.from("themes").select("*").eq("status", "available").order("sort_order").order("title"),
  ]);
  const row = settings as SettingsRow | null;
  return { themes: (themes ?? []) as ThemeRow[], nameThemes: row?.autopilot_name_themes, hasVoice: !!row?.elevenlabs_voice_id?.trim() };
}
