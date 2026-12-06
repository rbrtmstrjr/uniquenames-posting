import "server-only";
import type { createClient } from "@/lib/supabase/server";
import { EMPTY_HISTORY, HISTORY_CAPTIONS, postHistory, type CaptionHistory } from "./history";

type SB = Awaited<ReturnType<typeof createClient>>;
type DbError = { message: string; code?: string };

/** A read or write naming a column the database does not have yet (migration 009 not run). */
export const missingColumn = (e: DbError | null | undefined) =>
  !!e && (e.code === "PGRST204" || e.code === "42703" || /schema cache|column .* does not exist/i.test(e.message));

const rows = <T>(data: unknown): T[] => (Array.isArray(data) ? (data as T[]) : []);

/** The latest post captions, newest first. Before 009 the styles are unknown and the tags come from the caption text. */
export async function loadPostHistory(sb: SB): Promise<CaptionHistory> {
  const q = (cols: string) => sb.from("posts").select(cols).order("created_at", { ascending: false }).limit(HISTORY_CAPTIONS);
  let { data, error } = await q("id, caption, caption_style, hashtag_set");
  if (missingColumn(error)) ({ data, error } = await q("id, caption"));
  if (error) {
    console.warn("caption history: could not read the latest posts:", error.message);
    return EMPTY_HISTORY;
  }
  return postHistory(rows(data));
}
