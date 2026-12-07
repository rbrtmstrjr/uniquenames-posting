import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { EMPTY_HISTORY, HISTORY_CAPTIONS, postHistory, type CaptionHistory } from "@/lib/captions/history";

/** The latest reel captions (newest first) with their styles and hashtag sets: a new caption is written against them. */
export async function loadReelHistory(sb: SupabaseClient): Promise<CaptionHistory> {
  const { data, error } = await sb.from("name_reels").select("id, caption, caption_style, hashtag_set").order("created_at", { ascending: false }).limit(HISTORY_CAPTIONS);
  if (error) {
    console.warn("reel caption history: could not read the latest reels:", error.message);
    return EMPTY_HISTORY;
  }
  return postHistory(Array.isArray(data) ? data : []);
}
