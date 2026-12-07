import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { NameReelRow, SettingsRow, ThemeRow } from "@/lib/db/types";
import { aiCaption, type PostCaption } from "@/lib/ai/caption";
import type { CaptionHistory } from "@/lib/captions/history";
import type { CaptionName } from "@/lib/captions/styles";
import { isLetter } from "@/lib/series/letter";
import { loadReelHistory } from "./history";

type ReelBits = Pick<NameReelRow, "gender" | "style" | "letter" | "name_theme" | "theme_id" | "title">;

/** What the caption writer needs when the caller has it already (the create flow reads these once). */
export interface ReelCaptionContext {
  settings?: SettingsRow; theme?: ThemeRow | null; history?: CaptionHistory;
  /** Styles not to use (a rewrite avoids the current one). */
  avoid?: string[];
  /** Write with the AI even when the settings switch is off (the owner pressed Rewrite). */
  forceAi?: boolean;
}

/**
 * A reel's caption: the same writer as a post's (a style the last one did not use, written against the latest
 * captions, with hashtags that differ), for the reel's names. Never throws: without the AI, or on a failure, it is the
 * template line (`source` says which).
 */
export async function reelCaption(sb: SupabaseClient, reel: ReelBits, names: CaptionName[], ctx: ReelCaptionContext = {}): Promise<PostCaption> {
  const [settings, theme, history] = await Promise.all([
    ctx.settings ?? sb.from("settings").select("*").eq("id", 1).single().then((r) => r.data as SettingsRow),
    ctx.theme !== undefined ? ctx.theme
      : reel.theme_id ? sb.from("themes").select("*").eq("id", reel.theme_id).maybeSingle().then((r) => (r.data as ThemeRow | null)) : null,
    ctx.history ?? loadReelHistory(sb),
  ]);
  // A reel whose theme was deleted still gets a caption: its title stands in for the set.
  const captionTheme = theme ?? { title: reel.title, backdrop: "", outfit: "", props: "", lighting: "", palette: "" };
  return aiCaption({
    theme: captionTheme, gender: reel.gender, style: reel.style, names,
    letter: isLetter(reel.letter) ? reel.letter : null,
    nameTheme: reel.name_theme ? { title: reel.name_theme, hint: null } : null,
    settings: ctx.forceAi ? { ...settings, caption_ai: true } : settings,
    history, avoid: ctx.avoid,
  });
}
