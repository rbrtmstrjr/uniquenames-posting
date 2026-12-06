import type { MeaningCategory } from "@/lib/names/categories";

export type Gender = "boy" | "girl";
export type NameStyle = "two-word" | "single";
// "pending" = suggested by AI, waiting for the owner's approval. Never planned or counted as stock.
export type NameStatus = "available" | "reserved" | "used" | "skip" | "pending";
export type ThemeStatus = "available" | "used" | "archived" | "pending";
/** Where the card text sits; "auto" keeps v1's per-shot placement. Matches settings_text_position_check. */
export const TEXT_POSITIONS = [
  "auto", "top-left", "top-center", "top-right", "middle-left", "middle-center", "middle-right", "bottom-left", "bottom-center", "bottom-right",
] as const;
export type TextPosition = (typeof TEXT_POSITIONS)[number];
/** The column defaults of the v2 settings fields (supabase/migrations/002_v2.sql). */
export const TEXT_SETTINGS_DEFAULTS = {
  title_font: "poppins", meaning_font: "poppins", mark_font: "poppins",
  title_size: 95, meaning_size: 37, mark_size: 21, text_position: "auto", caption_ai: true,
} as const satisfies Pick<SettingsRow, "title_font" | "meaning_font" | "mark_font" | "title_size" | "meaning_size" | "mark_size" | "text_position" | "caption_ai">;
export type PostStatus = "generating" | "ready" | "posted";
export type CardStatus = "queued" | "generating" | "restamp" | "done" | "failed";
/**
 * "cta" (migration 010) = the closing "follow" card of a post: name = the message ("/" = a line break), meaning = "".
 * "cover" (migration 023) = the front card, the post's first picture: name = the title's main line ("'S' Names"),
 * meaning = its second line ("for baby boy", or ""), title_pos = where the title is stamped.
 */
export type CardKind = "post" | "preview" | "cta" | "cover";
/** Where the front card's title is stamped (cards.title_pos, migration 023). */
export type TitlePlace = "top" | "bottom";

export interface NameRow {
  id: string; name: string; meaning: string; gender: Gender; style: NameStyle; status: NameStatus;
  post_id: string | null; position: number | null; created_at: string; updated_at: string;
  /** Name Nest (migration 015; absent before it runs): the origin, and the US SSA rank for its gender + that list's year. */
  origin?: string | null; us_rank?: number | null; us_year?: number | null;
  /** The names PDF (migration 018; absent before it runs): the meaning group the name is listed under; null = not sorted yet. */
  meaning_category?: MeaningCategory | null;
  /** Autopilot (migration 022): why Autopilot skipped this name (status 'skip'). */
  autopilot_note?: string | null;
}
export interface ThemeRow {
  id: string; title: string; gender: Gender; backdrop: string; outfit: string; props: string; lighting: string; palette: string;
  status: ThemeStatus; sort_order: number; used_on: string | null; preview_card_id: string | null; created_at: string; updated_at: string;
}
export interface PostRow {
  id: string; request_id: string | null; post_date: string; gender: Gender; style: NameStyle; theme_id: string; caption: string;
  status: PostStatus; posted_at: string | null; created_at: string; updated_at: string;
  /** The post's fonts (migration 003; absent before it runs). null = the fonts in settings. */
  title_font?: string | null; meaning_font?: string | null; mark_font?: string | null;
  /** The child's age chosen on Today (migration 004; absent before it runs): 'random' | 'newborn' | '1'..'7'; null = a post made before ages. */
  subject_age?: string | null;
  /** Migration 009 (absent before it runs): the caption style used (story, spotlight, question, choice, fact, compliment, template) and the hashtag set. */
  caption_style?: string | null; hashtag_set?: string | null;
  /** Migration 011 (absent before it runs): an A–Z series part ('az', the shared series id, part 1 = A–M / 2 = N–Z); null on an ordinary post. */
  series?: string | null; series_id?: string | null; series_part?: number | null;
  /** Migration 013 (absent before it runs): a post by letter's capital letter (every name starts with it); null otherwise. */
  letter?: string | null;
  /** Migration 017 (absent before it runs): a post by initials' two capitals ('AR' = first name A, middle name R); null otherwise. */
  initials?: string | null;
  /** Autopilot (migration 022): a name-theme post's title ("Biblical"); null otherwise. */
  name_theme?: string | null;
  /** Migration 021 (absent before it runs): Post now / Schedule to Facebook. fb_state guards against posting twice. */
  fb_post_id?: string | null; fb_permalink?: string | null; fb_state?: FacebookState | null;
  fb_scheduled_for?: string | null; fb_attempt_at?: string | null; fb_error?: string | null;
}
/** publishing = sending now; failed = Facebook said no before the post existed (safe to retry); unsure = no answer. */
export type FacebookState = "publishing" | "published" | "scheduled" | "failed" | "unsure";
export interface CardRow {
  id: string; post_id: string | null; theme_id: string; kind: CardKind; position: number; name_id: string | null;
  name: string; meaning: string; shot: string; prompt: string; seed: number; status: CardStatus; error: string | null;
  photo_path: string | null; card_path: string | null; version: number; selected: boolean; order_index: number;
  queued_at: string; claimed_at: string | null; started_at: string | null; finished_at: string | null; attempts: number;
  created_at: string; updated_at: string;
  /** Autopilot (migration 022): the photo check; null on cards of posts made by hand. */
  check_state?: CardCheckState | null; check_note?: string | null; remakes?: number;
  /** The front card (migration 023; absent before it runs): where its title is stamped; null on every other card. */
  title_pos?: TitlePlace | null;
}
/** How the PC stamps a card (migration 015): 'classic' = Unique Names, 'name-nest' = brand colours + the US rank / origin line. */
export type CardLayout = "classic" | "name-nest";
export interface SettingsRow {
  id: 1; caption_template: string; hashtags: string; handle: string; min_images: number; max_images: number;
  width: number; height: number; sound_on: boolean;
  /** v2 card text: font ids from the font catalog; sizes in px on a 1080 px card (title 40–180, meaning 16–90, mark 12–48). */
  title_font: string; meaning_font: string; mark_font: string;
  title_size: number; meaning_size: number; mark_size: number;
  text_position: TextPosition; caption_ai: boolean;
  /** Captions (migration 009; absent before it runs): the tags on every post (≤ 2) and the pool one tag per post is rotated from. */
  hashtags_always?: string; hashtag_pool?: string;
  /** Closing card (migration 010; absent before it runs): on/off and its messages, one per line ("/" = a line break, {gender}). */
  cta_enabled?: boolean; cta_messages?: string;
  /** Name Nest (migration 015; absent before it runs): how the PC stamps a card ('classic' = Unique Names). */
  card_layout?: CardLayout;
  updated_at: string;
  /** Autopilot (migration 022): the name themes, one per line ("Title" or "Title (hint)"). */
  autopilot_name_themes?: string;
  /** Front card (migration 023; absent before it runs): a front card on every new post (default on). */
  cover_enabled?: boolean;
}
/*
 * Leftovers of the removed Reels feature. Only lib/reels and the old migration tests (tests/sql/migration-007, -008
 * and -012) still use them; they go together with those tests and migration 025.
 */
/** The 8 visual themes of migration 007 (hidden from 012 on: kept so old reels can still re-render / redo images). */
export const LEGACY_THEME_IDS = ["knitted", "animated3d", "watercolor", "clay", "papercraft", "anime", "sketch", "cinematic"] as const;
export type LegacyThemeId = (typeof LEGACY_THEME_IDS)[number];
/** The 2 styles of migration 012, built from the owner's prompt guides (docs/reference/*-parenting-prompt.md). */
export const GUIDE_THEME_IDS = ["crayon", "redthread"] as const;
export type GuideThemeId = (typeof GUIDE_THEME_IDS)[number];
/** Every theme id the database can hold, the 2 guide styles first. */
export const REEL_THEME_IDS = [...GUIDE_THEME_IDS, ...LEGACY_THEME_IDS] as const;
export type ReelThemeId = (typeof REEL_THEME_IDS)[number];
/** Red Thread: how the thread looks in a line's picture (migration 012, reel_scenes_thread_check). */
export const REEL_THREADS = ["plain", "tight", "stretched", "tangled", "loose"] as const;
export type ReelThread = (typeof REEL_THREADS)[number];
export type ThemePreviewStatus = "missing" | "queued" | "making" | "ready" | "failed";
/** A visual theme (migration 007): a fixed positive-only style block + one preview picture made by the PC. */
export interface ReelThemeRow {
  id: ReelThemeId;
  label: string;
  emoji: string;
  blurb: string;
  /** The positive-only style block put in front of every image prompt. */
  style: string;
  /** Expressive faces; false = feelings show through pose only (knitted, papercraft). */
  faces: boolean;
  /** The worker turns the picture grey after Z-Image (sketch). */
  grayscale: boolean;
  sort: number;
  /** Migration 012 (absent before it runs): shown in the pickers (false = an old theme kept for old reels only). */
  active?: boolean;
  /** Migration 012: the worker keeps only strong reds and turns the rest grey (Red Thread). */
  keep_red?: boolean;
  /** Migration 012: the whole preview prompt, verbatim (null = the worker builds the old fixed moment). */
  preview_prompt?: string | null;
  /** `themes/<id>/preview-v<version>.jpg` in the reels bucket. */
  preview_path: string | null;
  preview_status: ThemePreviewStatus;
  error: string | null;
  version: number; claimed_at: string | null; created_at: string; updated_at: string;
}
/**
 * The camera move per line (reel_scenes_motion_check). New scripts only use push_in / pull_out / hold (008); the pans,
 * tilts and punch stay valid for rows written before 008 (the render plays them as push_in / pull_out).
 */
export const REEL_MOTIONS = ["push_in", "pull_out", "pan_left", "pan_right", "tilt_up", "tilt_down", "punch", "hold"] as const;
export type ReelMotion = (typeof REEL_MOTIONS)[number];
/** The moves the script engine assigns from migration 008 on. */
export const REEL_MOTIONS_V2 = ["push_in", "pull_out", "hold"] as const;
/** A line's shot size (migration 008, reel_scenes_shot_size_check). */
export const REEL_SHOT_SIZES = ["wide", "medium", "close", "detail", "pov", "broll"] as const;
export type ReelShotSize = (typeof REEL_SHOT_SIZES)[number];
/** Who is in a line's picture (migration 008, reel_scenes_subject_check): mom = the parent, baby = the child. */
export const REEL_SUBJECTS = ["mom", "baby", "both", "object", "none"] as const;
export type ReelSubject = (typeof REEL_SUBJECTS)[number];
/** The script's two characters (reels.doll_cast); the short tags (playbook v2) are absent on older reels. */
export interface ReelCast {
  adult: string; child: string; adult_tag?: string; child_tag?: string;
  /** The child's age phrase put first in every picture of the child ("a 10-month-old baby boy"); absent on older reels. */
  child_age?: string;
}
export interface WorkerStatusRow {
  id: 1; last_seen: string | null; comfyui_ok: boolean; gpu: string | null; current_card_id: string | null;
  worker_version: string | null; message: string | null; updated_at: string;
}

/** A names PDF made for a buyer (migration 018, Names > Past exports). The password is read only on demand. */
export interface ExportLogRow {
  id: string; created_at: string; buyer: string; gender: "girl" | "boy" | "both"; name_count: number; file_name: string; pack: string;
}

/** Autopilot (migration 022). */
export type AutopilotRunStatus = "running" | "waiting" | "paused" | "done" | "stopped";
export type AutopilotSlot = "morning" | "afternoon";
export type AutopilotItemState = "planned" | "naming" | "making" | "checking" | "scheduled" | "held";
export type CardCheckState = "pending" | "passed" | "failed" | "removed";
export type AutopilotEventKind = "run" | "name_added" | "name_skipped" | "card_remade" | "card_removed" | "post_scheduled" | "post_held";
export interface AutopilotEvent { at: string; kind: AutopilotEventKind; text: string }
export interface AutopilotRunRow {
  id: string; status: AutopilotRunStatus; days: number; first_day: string; message: string | null; events: AutopilotEvent[];
  input_tokens: number; output_tokens: number; tick_until: string | null; created_at: string; finished_at: string | null; updated_at: string;
}
export interface AutopilotItemRow {
  id: string; run_id: string; day: string; slot: AutopilotSlot; gender: Gender; scheduled_for: string;
  letter: string | null; name_theme: string | null; name_count: number; post_id: string | null; state: AutopilotItemState;
  lookalike_done: boolean; attempts: number; note: string | null; created_at: string; updated_at: string;
}
