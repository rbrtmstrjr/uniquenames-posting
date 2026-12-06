import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Gender, NameStatus, NameStyle } from "@/lib/db/types";
import { US_LIST, US_NOTE } from "@/lib/names/us-list";

export interface CleanupRow { id: string; name: string; gender: Gender; style: NameStyle; status: NameStatus; autopilot_note?: string | null }

/** The names the US check may skip: available ones and pending ones (made before the check existed, never checked). */
export const CHECKABLE: NameStatus[] = ["available", "pending"];
/** What the check reads: those, plus skipped names (only the ones with the US note can come back). */
const READABLE: NameStatus[] = [...CHECKABLE, "skip"];
const PAGE = 1000; // PostgREST's default max-rows

/**
 * Which available or pending names are not US names. Used, reserved and skipped names are never checked, and a name
 * with any note is kept: it was skipped once and brought back by the owner ("Not a US name", or one of Autopilot's
 * own skips: names-step's "any note = restored" rule). A skipped name with the US note that passes the rule now
 * (the rule got wider) goes to `restore`; one that still fails, or has another note, stays as it is.
 */
export function usCleanupPlan(rows: CleanupRow[]): { skip: string[]; restore: string[]; checked: number } {
  const skip: string[] = [];
  const restore: string[] = [];
  let checked = 0;
  for (const r of rows) {
    const ok = () => (r.style === "two-word" ? US_LIST.isUsTwoWord(r.name, r.gender) : US_LIST.isUsName(r.name, r.gender));
    if (r.status === "skip") {
      if (r.autopilot_note === US_NOTE && ok()) restore.push(r.id);
      continue;
    }
    if (!CHECKABLE.includes(r.status)) continue;
    checked++;
    if (r.autopilot_note) continue;
    if (!ok()) skip.push(r.id);
  }
  return { skip, restore, checked };
}

/** Every available or pending name, and every skipped one with the US note, read in pages of 1,000 (a single select is capped there). Throws on a read error. */
export async function readCheckableNames(sb: SupabaseClient): Promise<CleanupRow[]> {
  const out: CleanupRow[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await sb.from("names").select("id, name, gender, style, status, autopilot_note")
      .in("status", READABLE).or(`status.neq.skip,autopilot_note.eq."${US_NOTE}"`).order("id").range(from, from + PAGE - 1);
    if (error) throw new Error(error.message);
    out.push(...((data ?? []) as CleanupRow[]));
    if ((data?.length ?? 0) < PAGE) break;
  }
  return out;
}
