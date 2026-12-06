import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Gender, NameStyle } from "@/lib/db/types";
import { judgeNames } from "@/lib/autopilot/judge-names";
import type { NamesDeps, StockName } from "@/lib/autopilot/names-step";
import { supabaseRepo, type RepoName } from "@/lib/autopilot/repo";
import { autopilotSuggest } from "@/lib/autopilot/wiring";
import { REEL_NAMES } from "./plan";
import { keepUsNames, usGateOn } from "@/lib/names/us-list";

const PAGE = 1000;

/**
 * The reel's stock (spec "Names: the reel list"): a saved name that is on no reel yet and is still unused or used by a
 * post (a reel never changes a name's status), and, on a page that aims at the US, a real US name.
 */
export function isReelStock(n: StockName, gender: Gender, style: NameStyle): boolean {
  if (n.name_reel_id || (n.status !== "available" && n.status !== "used")) return false;
  return !usGateOn() || keepUsNames([n], gender, { style }).kept.length > 0;
}

/** Every saved name with its reel (read in pages: PostgREST stops at 1000 rows). */
async function allReelNames(sb: SupabaseClient): Promise<RepoName[]> {
  const out: RepoName[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await sb.from("names").select("id, name, meaning, gender, style, status, autopilot_note, name_reel_id").order("id").range(from, from + PAGE - 1);
    if (error) throw new Error(`Could not read the names: ${error.message}`);
    const rows = (data ?? []) as RepoName[];
    out.push(...rows);
    if (rows.length < PAGE) return out;
  }
}

/** The names step's dependencies for a reel: Autopilot's check and AI ideas, the reel stock, and no skipping. */
export function reelNamesDeps(sb: SupabaseClient, o: { gender: Gender; style: NameStyle; minGood?: number }): NamesDeps {
  const base = supabaseRepo(sb);
  return {
    repo: {
      allNames: () => allReelNames(sb),
      // A reel never skips a name: a name that is not good for it simply stays where it is.
      skipName: async () => {},
      setMeaning: base.setMeaning,
      addNames: base.addNames,
    },
    judge: judgeNames,
    suggest: autopilotSuggest,
    rng: Math.random,
    minGood: o.minGood ?? REEL_NAMES,
    isStock: (n) => isReelStock(n, o.gender, o.style),
  };
}
