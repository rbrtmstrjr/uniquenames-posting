import { createClient } from "@/lib/supabase/server";
import type { NameReelRow, NameReelSlideRow } from "@/lib/db/types";

/** The newest 60 reels (the Reels page). */
export async function listReels(): Promise<NameReelRow[]> {
  const sb = await createClient();
  const { data } = await sb.from("name_reels").select("*").order("created_at", { ascending: false }).limit(60);
  return (data ?? []) as NameReelRow[];
}

/** One reel with its slides in order, or null. */
export async function getReel(id: string): Promise<{ reel: NameReelRow; slides: NameReelSlideRow[] } | null> {
  const sb = await createClient();
  const { data: reel } = await sb.from("name_reels").select("*").eq("id", id).maybeSingle();
  if (!reel) return null;
  const { data: slides } = await sb.from("name_reel_slides").select("*").eq("reel_id", id).order("position");
  return { reel: reel as NameReelRow, slides: (slides ?? []) as NameReelSlideRow[] };
}
