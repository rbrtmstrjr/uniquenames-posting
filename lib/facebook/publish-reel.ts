import "server-only";
import { revalidatePath } from "next/cache";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { NameReelFbState, NameReelRow } from "@/lib/db/types";
import { splitCaption, tagsInText } from "@/lib/captions/hashtags";
import { UUID_RE } from "@/lib/actions/helpers";
import { FacebookError, facebookConfig, graphClient } from "./graph";
import { scheduleProblem, SCHEDULE_MIN_MS, STALE_PUBLISHING_MS } from "./schedule";
import { NOT_CONNECTED, explain, type PublishErrorKind, type PublishResult } from "./publish";

// Post now / Schedule a Name Reel to Facebook: the made video, through the Reels API (start, Facebook fetches the file
// from a signed link, finish). Like posts, fb_state is taken with one conditional update before anything is sent, so
// the same reel is never posted twice (a double tap, two tabs, or a retry after Facebook went quiet).

/** The signed link Facebook fetches the video from. */
const LINK_TTL_S = 3600;
const NOT_MADE = "This reel is not ready yet. Wait for the video to be made, then post.";
const REMADE = "This reel was just changed, so its video is being made again. Wait for the new video, then post.";
const UNSURE = "Facebook didn't answer while the reel was being created, so it may or may not be on your Page. Check your Page first, and use Retry anyway only if it isn't there.";

const no = (error: string, errorKind: PublishErrorKind): PublishResult => ({ ok: false, error, errorKind });
const kindOf = (e: unknown): PublishErrorKind => (e instanceof FacebookError ? e.kind : "other");

export async function publishReel(sb: SupabaseClient, reelId: string, input: {
  caption: string;
  /** ISO time to schedule at (Facebook holds the reel until then); absent = post now. */
  scheduledAt?: string | null;
  /** The owner checked the Page after an "unsure" and chose Retry anyway. */
  retryUnsure?: boolean;
}): Promise<PublishResult> {
  if (!UUID_RE.test(reelId ?? "")) return no("Reel not found.", "invalid");
  const cfg = facebookConfig();
  if (!cfg) return no(NOT_CONNECTED, "not_connected");
  const caption = String(input.caption ?? "");
  if (caption.length > 5000) return no("The caption is too long.", "invalid");
  let scheduledAt: Date | null = null;
  if (input.scheduledAt) {
    scheduledAt = new Date(input.scheduledAt);
    if (Number.isNaN(scheduledAt.getTime())) return no("Pick a valid date and time.", "invalid");
    const ahead = scheduledAt.getTime() - Date.now();
    if (scheduleProblem(scheduledAt, new Date())) {
      return no(ahead < SCHEDULE_MIN_MS ? "Pick a time at least 15 minutes from now." : "Facebook schedules up to 29 days ahead. Pick an earlier date.", "invalid");
    }
  }

  const { data: row, error: readErr } = await sb.from("name_reels").select("*").eq("id", reelId).maybeSingle();
  if (readErr) return no(readErr.message, "db");
  if (!row) return no("Reel not found.", "invalid");
  const r = row as NameReelRow;
  if (r.fb_state === "published" || r.fb_state === "scheduled") return no("This reel is already on Facebook.", "invalid");
  if (r.status !== "ready" || !r.video_path) return no(NOT_MADE, "invalid");

  // The caption as shown in the box is saved on the reel first (the same fields as editing it by hand).
  if (caption !== (r.caption ?? "")) {
    const words = (c: string | null) => splitCaption(c ?? "").text.replace(/\s+/g, " ");
    const tags = tagsInText(caption);
    const { data: saved, error: saveErr } = await sb.from("name_reels").update({
      caption, hashtag_set: tags.length ? tags.join(" ") : null,
      caption_style: words(caption) === words(r.caption) ? (r.caption_style ?? null) : null,
    }).eq("id", reelId).select("id");
    if (saveErr || !saved?.length) return no(`Could not save the caption: ${saveErr?.message ?? "Reel not found."} Nothing was posted.`, "db");
  }

  // The lock: from "no Facebook reel yet" only (unsure only on purpose; a stale 'publishing' counts as unsure), and only
  // while the reel is still ready with the very video read above (an edit in another tab clears it to make it again).
  const staleBefore = new Date(Date.now() - STALE_PUBLISHING_MS).toISOString();
  const from = ["fb_state.is.null", "fb_state.eq.failed", ...(input.retryUnsure ? ["fb_state.eq.unsure", `and(fb_state.eq.publishing,fb_attempt_at.lt.${staleBefore})`] : [])];
  const { data: locked, error: lockErr } = await sb.from("name_reels")
    .update({ fb_state: "publishing", fb_attempt_at: new Date().toISOString(), fb_error: null })
    .eq("id", reelId).eq("status", "ready").eq("video_path", r.video_path).or(from.join(",")).select("id");
  if (lockErr) return no(lockErr.message, "db");
  if (!locked?.length) {
    // Why it was not taken: the reel as it is now.
    const { data: nowRow } = await sb.from("name_reels").select("status, video_path, fb_state").eq("id", reelId).maybeSingle();
    const now = (nowRow ?? r) as Pick<NameReelRow, "status" | "video_path" | "fb_state">;
    if (now.fb_state === "published" || now.fb_state === "scheduled") return no("This reel is already on Facebook.", "invalid");
    if (now.status !== "ready" || now.video_path !== r.video_path) return no(REMADE, "invalid");
    return no(now.fb_state === "unsure" || now.fb_state === "publishing"
      ? "This reel may already be on Facebook. Check your Page, then use Retry anyway if it isn't there."
      : "This reel is being sent to Facebook right now. Reload the page in a moment.", "invalid");
  }
  // Records what happened; a database error is logged and reported (the reel may still say "sending").
  const settle = async (state: NameReelFbState, error: string | null, videoId?: string): Promise<PublishResult | null> => {
    const { error: e } = await sb.from("name_reels")
      .update({ fb_state: state, fb_error: error ? error.slice(0, 500) : null, ...(videoId ? { fb_video_id: videoId } : {}) }).eq("id", reelId);
    if (!e) return null;
    console.error("publishReel: could not record", state, e.message);
    return no(`${error ?? "Something went wrong."} The app also could not record it (${e.message}). Check your Page and don't post this reel again yet: reload the page.`, "db");
  };

  // 1. Start, then Facebook fetches the video from a short-lived signed link.
  const fb = graphClient(cfg);
  let videoId: string;
  try {
    const { data: links, error: linkErr } = await sb.storage.from("name-reels").createSignedUrls([r.video_path], LINK_TTL_S);
    const url = links?.[0]?.signedUrl ?? "";
    if (linkErr || !url) throw new Error(linkErr?.message || "could not make a link to the video");
    videoId = (await fb.startReel()).videoId;
    await fb.uploadReelFromUrl(videoId, url);
  } catch (e) {
    const msg = explain(e);
    return (await settle("failed", msg)) ?? no(msg, kindOf(e));
  }

  // 2. Finish: publish now or schedule. No answer here = unknown: never retried by itself.
  try {
    await fb.finishReel({ videoId, description: caption, scheduledAt: scheduledAt ?? undefined });
  } catch (e) {
    if (e instanceof FacebookError && e.kind === "network") {
      // The id from start is kept, so the owner can find (or cancel) the reel on the Page.
      return (await settle("unsure", UNSURE, videoId)) ?? no(UNSURE, "unsure");
    }
    const msg = explain(e);
    return (await settle("failed", msg)) ?? no(msg, kindOf(e));
  }

  // 3. On Facebook: remember it.
  const permalink = `https://www.facebook.com/reel/${videoId}`;
  const state = scheduledAt ? "scheduled" as const : "published" as const;
  const at = scheduledAt ? scheduledAt.toISOString() : null;
  const { error: saveErr } = await sb.from("name_reels").update({
    fb_video_id: videoId, fb_permalink: permalink, fb_state: state, fb_scheduled_for: at,
    fb_attempt_at: new Date().toISOString(), fb_error: null,
  }).eq("id", reelId);
  revalidatePath("/reels");
  if (saveErr) return no(`It is on Facebook, but the app could not record it (${saveErr.message}). Don't post it again: reload the page.`, "db");
  return { ok: true, state, permalink, scheduledFor: at };
}
