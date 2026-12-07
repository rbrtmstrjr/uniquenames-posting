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
  /** Name Reels (migration 026): the reel this name is listed on (a reel never changes `status`). */
  name_reel_id?: string | null;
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
  /** Name Reels (migration 026; absent before it runs): the ElevenLabs voice, and the voice sample the PC made for it. */
  elevenlabs_voice_id?: string | null; voice_sample_path?: string | null;
  voice_sample_voice_id?: string | null; voice_sample_claimed_at?: string | null;
  /** Why the PC could not make the sample for `voice_sample_voice_id` (shown with Try again); null = no error. */
  voice_sample_error?: string | null;
  /** Name Reels (migration 027; absent before it runs): names per reel, 15 to 30; null = Random (15 to 30 per reel). */
  reel_name_count?: number | null;
}
export interface WorkerStatusRow {
  id: 1; last_seen: string | null; comfyui_ok: boolean; gpu: string | null; current_card_id: string | null;
  worker_version: string | null; message: string | null; updated_at: string;
}

/** A names PDF made for a buyer (migration 018, Names > Past exports). The password is read only on demand. */
export interface ExportLogRow {
  id: string; created_at: string; buyer: string; gender: "girl" | "boy" | "both"; name_count: number; file_name: string; pack: string;
}

/** Name Reels (migration 026): 9:16 slideshow reels of baby names, made by the PC worker. */
export type NameReelStatus = "making" | "ready" | "attention";
export type NameReelSlideKind = "hook" | "name" | "closing";
export type NameReelFbState = "publishing" | "published" | "scheduled" | "failed" | "unsure";
export interface NameReelRow {
  id: string; created_at: string; updated_at: string; gender: Gender; style: NameStyle; letter: string | null; name_theme: string | null;
  title: string; follow_line: string; theme_id: string | null; subject_age: string | null; voice_id: string | null;
  status: NameReelStatus; version: number; claimed_at: string | null; attempts: number; error: string | null;
  music_path: string | null; music_seed: number; video_path: string | null; video_seconds: number | null; pc_path: string | null;
  caption: string | null; caption_style: string | null; hashtag_set: string | null;
  fb_video_id: string | null; fb_permalink: string | null; fb_state: NameReelFbState | null;
  fb_scheduled_for: string | null; fb_attempt_at: string | null; fb_error: string | null; files_removed_at: string | null;
}
export interface NameReelSlideRow {
  id: string; reel_id: string; position: number; kind: NameReelSlideKind; name_id: string | null; name: string | null; meaning: string | null;
  say_as: string | null; spoken: string; prompt: string; seed: number; shot: string | null; version: number;
  photo_path: string | null; voice_path: string | null; voice_seconds: number | null; voice_key: string | null; updated_at: string;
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
