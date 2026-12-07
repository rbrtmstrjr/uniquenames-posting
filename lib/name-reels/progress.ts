// Name Reels: how far a reel is (pure and client-safe). The PC works in this order: the voice lines, the photos, the
// music, then the video.
import type { NameReelFbState, NameReelRow, NameReelSlideRow } from "@/lib/db/types";

export type ReelStep = "voice" | "photos" | "music" | "video";
export const STEP_LABEL: Record<ReelStep, string> = { voice: "voice", photos: "photos", music: "music", video: "video" };

export type ReelProgressInput = Pick<NameReelRow, "music_path" | "video_path">;
export type ProgressSlide = Pick<NameReelSlideRow, "voice_path" | "photo_path">;
/** What the Reels list needs of a slide: the hook photo, and how far the voice and photos are. */
export type ListSlide = Pick<NameReelSlideRow, "id" | "reel_id" | "position" | "photo_path" | "voice_path">;

export interface ReelProgress {
  /** Slides with their voice line / photo done, out of `total`. */
  voice: number; photos: number; total: number; music: boolean; video: boolean;
  /** The first step not done yet, or null when everything is. */
  step: ReelStep | null;
}

/** How far a reel is. `slides` are all of the reel's slides (a reel has as many as its names + 2). */
export function reelProgress(reel: ReelProgressInput, slides: ProgressSlide[]): ReelProgress {
  const total = slides.length;
  const voice = slides.filter((s) => !!s.voice_path).length;
  const photos = slides.filter((s) => !!s.photo_path).length;
  const music = !!reel.music_path;
  const video = !!reel.video_path;
  const step: ReelStep | null = !total || voice < total ? "voice" : photos < total ? "photos" : !music ? "music" : !video ? "video" : null;
  return { voice, photos, total, music, video, step };
}

/**
 * The reel is on Facebook, going there, or may be there already (unsure: Facebook did not answer while it was being
 * posted): its slides can no longer be changed and it cannot be deleted here (the server refuses both too).
 */
const LOCKED = new Set<NameReelFbState>(["published", "scheduled", "publishing", "unsure"]);
export const onFacebook = (reel: Pick<NameReelRow, "fb_state">) => !!reel.fb_state && LOCKED.has(reel.fb_state);

/** A reel on Facebook (posted, scheduled, being sent, or maybe there) cannot be deleted here; the server refuses it too. */
export const canDeleteReel = (reel: Pick<NameReelRow, "fb_state">) => !onFacebook(reel);

export type ReelChip =
  | { kind: "making"; step: ReelStep | null }
  | { kind: "ready" } | { kind: "attention" } | { kind: "posting" } | { kind: "posted" }
  | { kind: "scheduled"; at: string };

/** The one status a reel row shows. A scheduled time that has passed counts as posted. */
export function reelChip(reel: Pick<NameReelRow, "status" | "fb_state" | "fb_scheduled_for">, progress: ReelProgress, now: number): ReelChip {
  if (reel.fb_state === "published") return { kind: "posted" };
  if (reel.fb_state === "scheduled" && reel.fb_scheduled_for) return Date.parse(reel.fb_scheduled_for) > now ? { kind: "scheduled", at: reel.fb_scheduled_for } : { kind: "posted" };
  if (reel.fb_state === "publishing") return { kind: "posting" };
  if (reel.status === "attention") return { kind: "attention" };
  if (reel.status === "making") return { kind: "making", step: progress.step };
  return { kind: "ready" };
}
