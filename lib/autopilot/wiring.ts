import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createPostCore } from "@/lib/posts/create";
import { publishPost } from "@/lib/facebook/publish";
import { remakeCard } from "@/lib/cards/remake";
import { suggestForLetter, suggestNames } from "@/lib/ai/suggest";
import { keepUsNames, usCandidates, usGateOn } from "@/lib/names/us-list";
import { NAME_COUNT, VIBE_MAX, filterNameSuggestions } from "@/lib/ai/suggest-filter";
import type { EngineDeps } from "./engine";
import { judgeNames } from "./judge-names";
import { judgeCard, judgeLookAlike } from "./judge-photos";
import { pickNames, type NamesDeps } from "./names-step";
import { supabaseRepo } from "./repo";

/** AI name ideas for a post: the By letter suggestions, or the name suggestions with the theme as the wish (no theme, as
 * for a Name Reel with neither: the pack's usual wish). */
const suggest: NamesDeps["suggest"] = async (i) => {
  if (i.target.kind === "letter") {
    const r = await suggestForLetter({ gender: i.gender, style: i.style, letter: i.target.letter, count: i.want, existing: i.existing, allNames: i.allNames });
    return r.ok ? { ok: true, names: r.result.fresh.map((n) => ({ name: n.name, meaning: n.meaning })) } : { ok: false, error: r.error };
  }
  const vibe = i.target.kind === "theme" ? `${i.target.title} baby names${i.target.hint ? ` (${i.target.hint})` : ""}`.slice(0, VIBE_MAX) : undefined;
  // Unique Names: the AI picks from the US names not yet in the library (the US gate below stays the guarantee).
  // The list is of single names, so two-word posts get no choices (isUsTwoWord gates them below).
  const choices = i.style === "single" && usGateOn() ? usCandidates(i.gender, { exclude: i.allNames }) : undefined;
  const r = await suggestNames({ gender: i.gender, style: i.style, count: Math.min(Math.max(i.want, NAME_COUNT.min), NAME_COUNT.max), vibe, existing: i.existing, choices });
  if (!r.ok) return { ok: false, error: r.error };
  return { ok: true, names: keepUsNames(filterNameSuggestions(r.data, i.allNames, i.style).fresh, i.gender, { style: i.style }).kept.map((n) => ({ name: n.name, meaning: n.meaning })) };
};

/** The same AI name ideas for Name Reels. */
export { suggest as autopilotSuggest };

/** The engine's real dependencies, on the service-role client. */
export function autopilotDeps(sb: SupabaseClient): EngineDeps {
  const repo = supabaseRepo(sb);
  return {
    repo,
    pickNames: (item, hint, deadline) => pickNames({ repo, judge: judgeNames, suggest, rng: Math.random }, item, hint, deadline),
    createPost: (input) => createPostCore(sb, input),
    schedule: async (postId, at) => {
      const { data, error } = await sb.from("posts").select("caption").eq("id", postId).maybeSingle();
      const caption = (data as { caption?: unknown } | null)?.caption;
      // A blank caption is refused like a missing one: Autopilot never posts an album with no words.
      if (error || typeof caption !== "string" || !caption.trim()) {
        return { ok: false, error: "Couldn't read the post's caption, so it was not scheduled.", errorKind: "db" };
      }
      // Nothing is scheduled with a card that is not checked (an owner edit after the check sets it back to pending).
      return publishPost(sb, postId, { caption, scheduledAt: at, requireChecked: true });
    },
    remake: (card, extra) => remakeCard(sb, card, extra),
    judgeCard: (card, url) => judgeCard(card, url),
    judgeLookAlike: (cards) => judgeLookAlike(cards),
    now: Date.now,
  };
}
