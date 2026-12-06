"use server";
import { revalidatePath } from "next/cache";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/server";
import type { NameReelRow, NameReelSlideRow, SettingsRow } from "@/lib/db/types";
import { activePack } from "@/packs";
import { pickNames } from "@/lib/autopilot/names-step";
import { loadReelHistory } from "@/lib/name-reels/history";
import { reelCaption } from "@/lib/name-reels/caption";
import { createReelCore, NAMES_DEADLINE_MS, reelHold, type CreateReelInput } from "@/lib/name-reels/create";
import { reelNamesDeps } from "@/lib/name-reels/names";
import { sayAsProblem, spokenFor } from "@/lib/name-reels/plan";
import { tagsInText, splitCaption } from "@/lib/captions/hashtags";
import { withFirst, withoutId } from "@/lib/captions/history";
import { nextSeed, UUID_RE } from "./helpers";
import { fail, requireOwner, type ActionResult } from "./result";
import { FacebookError, facebookConfig, graphClient } from "@/lib/facebook/graph";
import { NOT_CONNECTED, explain, type PublishResult } from "@/lib/facebook/publish";
import { publishReel } from "@/lib/facebook/publish-reel";
import { onFacebook } from "@/lib/name-reels/progress";

type SB = SupabaseClient;

const STALE = "This reel just changed (it may be being made right now). Try again.";
const NOT_FOUND = "Reel not found.";
const VIDEO_GONE = "Cancelled on Facebook. This reel's video file was already cleaned up from storage, so it can't be posted again. To post it, delete this reel and make a new one.";
const NAME_SLIDES_ONLY = "Only a name slide can be changed this way.";
const NOT_WAITING = "This reel is not waiting for you, so there is nothing to retry.";
const TIME_PASSED = "This reel's time has passed, so it is already on Facebook.";
/** A schedule this close to its time (or past it) can no longer be cancelled: Facebook is posting it. */
const CANCEL_MARGIN_MS = 60_000;
/** A reel can be made again only while it is not on Facebook: no Facebook state yet, or a failed post. */
const EDITABLE = "fb_state.is.null,fb_state.eq.failed";
/** The reel's files (voice lines, photos, music, the video), each under a folder keyed by the reel's id. */
const BUCKET = "name-reels";

/**
 * Best effort, after a change the database already took: the files the reel no longer uses (a replaced photo, voice line
 * or video) are removed from storage. A failure is only logged; the change stands.
 */
async function removeReplaced(sb: SB, paths: (string | null | undefined)[]): Promise<void> {
  const list = [...new Set(paths.filter((p): p is string => !!p))];
  if (!list.length) return;
  try {
    const { error } = await sb.storage.from(BUCKET).remove(list);
    if (error) console.error("name reels: could not remove the replaced files", list, error.message);
  } catch (e) {
    console.error("name reels: could not remove the replaced files", list, e instanceof Error ? e.message : e);
  }
}

/** The slide and its reel, or an error. */
async function slideAndReel(sb: SB, slideId: string): Promise<{ error: string } | { slide: NameReelSlideRow; reel: NameReelRow }> {
  const { data: slide, error } = await sb.from("name_reel_slides").select("*").eq("id", slideId).maybeSingle();
  if (error) return { error: error.message };
  if (!slide) return { error: NOT_FOUND };
  const { data: reel, error: reelError } = await sb.from("name_reels").select("*").eq("id", (slide as NameReelSlideRow).reel_id).maybeSingle();
  if (reelError) return { error: reelError.message };
  if (!reel) return { error: NOT_FOUND };
  return { slide: slide as NameReelSlideRow, reel: reel as NameReelRow };
}

/** Also said for "unsure": the reel may already be live, so it is not changed or deleted here. */
const ON_FACEBOOK = "This reel is on Facebook, scheduled, or may already be there, so it can't be changed.";

/**
 * The reel is made again: a new version, no video, back in line with a fresh 3 tries (a reel that needed attention
 * included). The worker makes whatever the slides lack (a voice line, a photo) first, then renders. A result it was
 * making for the old version is dropped (it saves by version). The write also needs the reel off Facebook (no state,
 * or a failed post), so a post from another tab in the meantime wins. A stale reel version is re-read and tried once
 * more. The old video is removed from storage once the reel no longer points at it.
 */
async function reRender(sb: SB, reel: NameReelRow): Promise<string | null> {
  let version = reel.version;
  let video = reel.video_path;
  for (let attempt = 0; attempt < 2; attempt++) {
    const { data, error } = await sb.from("name_reels")
      .update({ version: version + 1, video_path: null, status: "making", attempts: 0, error: null })
      .eq("id", reel.id).eq("version", version).or(EDITABLE).select("id");
    if (error) return error.message;
    if (data?.length) {
      await removeReplaced(sb, [video]);
      return null;
    }
    const { data: fresh, error: readError } = await sb.from("name_reels").select("version, fb_state, video_path").eq("id", reel.id).maybeSingle();
    if (readError) return readError.message;
    const f = fresh as Pick<NameReelRow, "version" | "fb_state" | "video_path"> | null;
    if (!f) return NOT_FOUND;
    if (onFacebook(f)) return ON_FACEBOOK;
    version = f.version;
    video = f.video_path;
  }
  return STALE;
}

/**
 * Change a slide (guarded by its version, which goes up by one), then set the reel to be made again. `slideChanged`
 * tells the caller whether the slide write went through, so a failure of the reel write is never mistaken for a
 * slide that did not change. The reel's Facebook state is read again just before (a swap's name check takes minutes,
 * and another tab may have posted it meanwhile). The photo / voice line the change replaces is removed from storage.
 */
async function editSlide(sb: SB, slide: NameReelSlideRow, reel: NameReelRow, patch: Record<string, unknown>): Promise<{ slideChanged: boolean; error: string | null }> {
  const { data: now, error: nowError } = await sb.from("name_reels").select("fb_state").eq("id", reel.id).maybeSingle();
  if (nowError) return { slideChanged: false, error: nowError.message };
  if (!now) return { slideChanged: false, error: NOT_FOUND };
  if (onFacebook(now as Pick<NameReelRow, "fb_state">)) return { slideChanged: false, error: ON_FACEBOOK };
  const { data, error } = await sb.from("name_reel_slides").update({ ...patch, version: slide.version + 1 }).eq("id", slide.id).eq("version", slide.version).select("id");
  if (error) return { slideChanged: false, error: error.message };
  if (!data?.length) return { slideChanged: false, error: STALE };
  const reRendered = await reRender(sb, reel);
  await removeReplaced(sb, ["photo_path" in patch ? slide.photo_path : null, "voice_path" in patch ? slide.voice_path : null]);
  return { slideChanged: true, error: reRendered };
}

export async function createReelAction(input: CreateReelInput): Promise<ActionResult<{ reelId: string }>> {
  await requireOwner();
  const sb = await createClient();
  const r = await createReelCore(sb, input);
  if (r.ok) revalidatePath("/reels");
  return r;
}

/** A name slide gets the next good name of the reel's list; the old name is free again for another reel. */
export async function swapReelNameAction(slideId: string): Promise<ActionResult> {
  await requireOwner();
  const sb = await createClient();
  const got = await slideAndReel(sb, slideId);
  if ("error" in got) return fail(got.error);
  const { slide, reel } = got;
  if (slide.kind !== "name") return fail(NAME_SLIDES_ONLY);
  if (onFacebook(reel)) return fail(ON_FACEBOOK);

  // The reel's own names are never stock (they are on this reel), so the next good name is a different one.
  const picked = await pickNames(
    reelNamesDeps(sb, { gender: reel.gender, style: reel.style, minGood: 1 }),
    { gender: reel.gender, style: reel.style, letter: reel.letter, name_theme: reel.name_theme, name_count: 1 },
    null, Date.now() + NAMES_DEADLINE_MS,
  );
  if (picked.kind === "hold") return fail(reelHold(picked.why));
  if (picked.kind !== "ok") return fail(picked.error);
  const { data: row, error: readError } = await sb.from("names").select("id, name, meaning").eq("id", picked.nameIds[0]).maybeSingle();
  if (readError) return fail(`Could not read the name: ${readError.message}`);
  const next = row as { id: string; name: string; meaning: string } | null;
  if (!next) return fail("That name is gone. Try again.");

  // Take the new name first (guarded), so a name never sits on two reels; put it back if the slide cannot be changed.
  const { data: taken, error: takeError } = await sb.from("names").update({ name_reel_id: reel.id }).eq("id", next.id).is("name_reel_id", null).select("id");
  if (takeError) return fail(takeError.message);
  if (!taken?.length) return fail("That name was just used in another reel. Try again.");
  const edit = await editSlide(sb, slide, reel, {
    name_id: next.id, name: next.name, meaning: next.meaning, say_as: null, voice_path: null,
    spoken: spokenFor("name", { name: next.name, meaning: next.meaning }, activePack().reels),
  });
  if (!edit.slideChanged) {
    // The slide still has the old name: put the new one back.
    await sb.from("names").update({ name_reel_id: null }).eq("id", next.id).eq("name_reel_id", reel.id);
    return fail(edit.error ?? STALE);
  }
  // The slide has the new name now, so the old one is free whatever happened to the reel's re-render.
  if (slide.name_id) {
    const { error: freeError } = await sb.from("names").update({ name_reel_id: null }).eq("id", slide.name_id).eq("name_reel_id", reel.id);
    if (freeError) console.error("swapReelNameAction: could not free the old name", freeError.message);
  }
  if (edit.error) return fail(edit.error);
  revalidatePath("/reels");
  return { ok: true };
}

/** A new photo for one slide (a new seed). */
export async function remakeReelPhotoAction(slideId: string): Promise<ActionResult> {
  await requireOwner();
  const sb = await createClient();
  const got = await slideAndReel(sb, slideId);
  if ("error" in got) return fail(got.error);
  if (onFacebook(got.reel)) return fail(ON_FACEBOOK);
  const edit = await editSlide(sb, got.slide, got.reel, { seed: nextSeed(got.slide.id, got.slide.version + 1, got.slide.seed), photo_path: null });
  if (edit.error) return fail(edit.error);
  revalidatePath("/reels");
  return { ok: true };
}

/** How to say a name (the voice line only; the screen keeps the spelling). null = say it as spelled. */
export async function setSayAsAction(slideId: string, sayAs: string | null): Promise<ActionResult> {
  await requireOwner();
  const clean = sayAs === null ? null : typeof sayAs === "string" ? sayAs.replace(/\s+/g, " ").trim() : "";
  if (clean !== null) {
    const problem = sayAsProblem(clean);
    if (problem) return fail(problem);
  }
  const sb = await createClient();
  const got = await slideAndReel(sb, slideId);
  if ("error" in got) return fail(got.error);
  const { slide, reel } = got;
  if (slide.kind !== "name") return fail(NAME_SLIDES_ONLY);
  if (onFacebook(reel)) return fail(ON_FACEBOOK);
  const edit = await editSlide(sb, slide, reel, {
    say_as: clean, voice_path: null,
    spoken: spokenFor("name", { name: slide.name ?? "", meaning: slide.meaning ?? "", sayAs: clean }, activePack().reels),
  });
  if (edit.error) return fail(edit.error);
  revalidatePath("/reels");
  return { ok: true };
}

/**
 * "Try again" on a reel that needs attention: back in line with a fresh 3 tries. When the voice in Settings is not the
 * one the reel was made with (a wrong voice ID was fixed), the reel takes the new voice: every line is spoken again and
 * the video made again.
 */
export async function retryReelAction(reelId: string): Promise<ActionResult> {
  await requireOwner();
  const sb = await createClient();
  const [{ data: row, error }, { data: settings }] = await Promise.all([
    sb.from("name_reels").select("*").eq("id", reelId).maybeSingle(),
    sb.from("settings").select("elevenlabs_voice_id").eq("id", 1).maybeSingle(),
  ]);
  if (error) return fail(error.message);
  const reel = row as NameReelRow | null;
  if (!reel) return fail(NOT_FOUND);
  if (reel.status !== "attention") return fail(NOT_WAITING);
  const voice = (settings as Pick<SettingsRow, "elevenlabs_voice_id"> | null)?.elevenlabs_voice_id?.trim() || null;
  const r = voice && voice !== reel.voice_id && !onFacebook(reel) ? await retryWithNewVoice(sb, reel, voice) : await retryAsItIs(sb, reel);
  if (r.ok) revalidatePath("/reels");
  return r;
}

async function retryAsItIs(sb: SB, reel: NameReelRow): Promise<ActionResult> {
  const { data, error } = await sb.from("name_reels")
    .update({ status: "making", attempts: 0, error: null, claimed_at: null }).eq("id", reel.id).eq("status", "attention").select("id");
  if (error) return fail(error.message);
  if (!data?.length) return fail(NOT_WAITING);
  return { ok: true };
}

/**
 * The reel takes the voice from Settings. Its slides lose their voice lines first (each guarded by its version, which
 * goes up by one), while the reel still waits for the owner (the PC never takes a reel that needs attention); then the
 * reel goes back in line under a new version with no video. The old voice lines and video are removed from storage.
 */
async function retryWithNewVoice(sb: SB, reel: NameReelRow, voice: string): Promise<ActionResult> {
  const { data: rows, error } = await sb.from("name_reel_slides").select("id, version, voice_path").eq("reel_id", reel.id);
  if (error) return fail(error.message);
  const replaced: (string | null)[] = [];
  try {
    for (const s of (rows ?? []) as Pick<NameReelSlideRow, "id" | "version" | "voice_path">[]) {
      const { data, error: slideError } = await sb.from("name_reel_slides")
        .update({ voice_path: null, voice_seconds: null, voice_key: null, version: s.version + 1 }).eq("id", s.id).eq("version", s.version).select("id");
      if (slideError) return fail(slideError.message);
      if (!data?.length) return fail(STALE);
      replaced.push(s.voice_path);
    }
    const { data, error: reelError } = await sb.from("name_reels")
      .update({ voice_id: voice, version: reel.version + 1, video_path: null, status: "making", attempts: 0, error: null, claimed_at: null })
      .eq("id", reel.id).eq("version", reel.version).eq("status", "attention").select("id");
    if (reelError) return fail(reelError.message);
    if (!data?.length) return fail(STALE);
    replaced.push(reel.video_path);
    return { ok: true };
  } finally {
    await removeReplaced(sb, replaced);
  }
}

/** The storage folders of a reel (voice lines, photos, music, the video), each keyed by the reel's id. */
const REEL_FOLDERS = ["voice", "photos", "music", "video"] as const;

/** Delete a reel: its files, then the row (its slides go with it; its names are free again). Not while it is on Facebook. */
export async function deleteReelAction(reelId: string): Promise<ActionResult> {
  await requireOwner();
  const sb = await createClient();
  const { data: reel, error } = await sb.from("name_reels").select("id, fb_state").eq("id", reelId).maybeSingle();
  if (error) return fail(error.message);
  if (!reel) return fail(NOT_FOUND);
  if (onFacebook(reel as Pick<NameReelRow, "fb_state">)) {
    return fail("This reel is on Facebook (published, scheduled, being sent, or it may be there already), so it can't be deleted here.");
  }
  const paths: string[] = [];
  for (const folder of REEL_FOLDERS) {
    const prefix = `${folder}/${reelId}`;
    const { data: files, error: listError } = await sb.storage.from(BUCKET).list(prefix);
    if (listError) return fail(`Could not list the reel's files: ${listError.message}`);
    for (const f of (files ?? []) as { name: string }[]) paths.push(`${prefix}/${f.name}`);
  }
  if (paths.length) {
    const { error: removeError } = await sb.storage.from(BUCKET).remove(paths);
    if (removeError) return fail(`Could not remove the reel's files: ${removeError.message}`);
  }
  const { error: deleteError } = await sb.from("name_reels").delete().eq("id", reelId);
  if (deleteError) return fail(deleteError.message);
  revalidatePath("/reels");
  return { ok: true };
}

/** A caption edited by hand: the hashtag set becomes the tags in the text; the style stays only while the words are unchanged. */
export async function saveReelCaptionAction(reelId: string, caption: string): Promise<ActionResult> {
  await requireOwner();
  if (typeof caption !== "string" || caption.length > 5000) return fail("The caption is too long.");
  const sb = await createClient();
  const { data: reel, error } = await sb.from("name_reels").select("caption, caption_style").eq("id", reelId).maybeSingle();
  if (error) return fail(error.message);
  if (!reel) return fail(NOT_FOUND);
  const r = reel as Pick<NameReelRow, "caption" | "caption_style">;
  const words = (c: string | null) => splitCaption(c ?? "").text.replace(/\s+/g, " ");
  const tags = tagsInText(caption);
  const { data, error: saveError } = await sb.from("name_reels").update({
    caption, hashtag_set: tags.length ? tags.join(" ") : null,
    caption_style: words(caption) === words(r.caption) ? (r.caption_style ?? null) : null,
  }).eq("id", reelId).select("id");
  if (saveError) return fail(saveError.message);
  if (!data?.length) return fail(NOT_FOUND);
  revalidatePath("/reels");
  return { ok: true };
}

/** A fresh caption in a new style with new hashtags (works with the AI switch off: the owner asked). Unchanged on a failure. */
export async function rewriteReelCaptionAction(reelId: string): Promise<ActionResult<{ caption: string }>> {
  await requireOwner();
  const sb = await createClient();
  const [{ data: reel, error: reelError }, { data: settings, error: settingsError }, latest] = await Promise.all([
    sb.from("name_reels").select("*").eq("id", reelId).maybeSingle(),
    sb.from("settings").select("*").eq("id", 1).maybeSingle(),
    loadReelHistory(sb),
  ]);
  if (reelError) return fail("Couldn't load the reel. Your caption is unchanged. Try again in a moment.");
  if (!reel) return fail(NOT_FOUND);
  // Without the settings row the hashtags are unknown: writing would drop them, so stop here.
  if (settingsError || !settings) return fail("Could not read your settings. Your caption is unchanged. Try again in a moment.");
  const r = reel as NameReelRow;
  const { data: slides } = await sb.from("name_reel_slides").select("name, meaning, position, kind").eq("reel_id", reelId).eq("kind", "name").order("position");
  const names = ((slides ?? []) as { name: string | null; meaning: string | null }[]).filter((s) => s.name && s.meaning).map((s) => ({ name: s.name!, meaning: s.meaning! }));
  // The reel's own caption first: the new style and tags differ from it; the previous reel's style is avoided too.
  const others = withoutId(latest, reelId);
  const own = splitCaption(r.caption ?? "");
  const history = withFirst(others, { id: reelId, text: own.text, style: r.caption_style ?? null, set: r.hashtag_set ? tagsInText(r.hashtag_set) : own.tags });
  const avoid = [r.caption_style, others.styles[0]].filter((s): s is string => !!s);
  const made = await reelCaption(sb, r, names, { settings: settings as SettingsRow, history, avoid, forceAi: true });
  if (made.source !== "ai") return fail("Could not write a new caption right now. Your caption is unchanged. Try again in a moment.");
  const { data, error } = await sb.from("name_reels").update({ caption: made.caption, caption_style: made.caption_style, hashtag_set: made.hashtag_set }).eq("id", reelId).select("id");
  if (error) return fail(error.message);
  if (!data?.length) return fail(NOT_FOUND);
  revalidatePath("/reels");
  return { ok: true, caption: made.caption };
}

/** Post a reel to Facebook now, or schedule it. The logic is in lib/facebook/publish-reel.ts (it saves the caption first). */
export async function publishReelAction(reelId: string, input: {
  caption: string;
  /** ISO time to schedule at (Facebook holds the reel until then); absent = post now. */
  scheduledAt?: string | null;
  /** The owner checked the Page after an "unsure" and chose Retry anyway. */
  retryUnsure?: boolean;
}): Promise<PublishResult> {
  await requireOwner();
  const result = await publishReel(await createClient(), reelId, input);
  revalidatePath("/reels");
  return result;
}

/** Cancel a scheduled reel: Facebook deletes it, and the reel here is editable again. */
export async function cancelReelScheduleAction(reelId: string): Promise<ActionResult<{ videoGone?: boolean; message?: string }>> {
  await requireOwner();
  if (!UUID_RE.test(reelId ?? "")) return fail(NOT_FOUND);
  const cfg = facebookConfig();
  if (!cfg) return fail(NOT_CONNECTED);
  const sb = await createClient();
  const { data, error } = await sb.from("name_reels").select("*").eq("id", reelId).maybeSingle();
  if (error) return fail(error.message);
  const reel = data as NameReelRow | null;
  if (!reel) return fail(NOT_FOUND);
  if (reel.fb_state !== "scheduled" || !reel.fb_video_id) return fail("This reel is not scheduled on Facebook.");
  // By its time Facebook has posted it (the server's clock, with a minute to spare): cancelling would delete a live reel.
  if (reel.fb_scheduled_for && Date.parse(reel.fb_scheduled_for) - CANCEL_MARGIN_MS <= Date.now()) return fail(TIME_PASSED);
  try {
    await graphClient(cfg).deleteVideo(reel.fb_video_id);
  } catch (e) {
    // Facebook no longer has it (deleted on the Page already): the schedule is gone, so clear it here too.
    const gone = e instanceof FacebookError && e.kind === "other" && (e.code === 100 || e.code === 803) && /does not exist|cannot be loaded|unknown/i.test(e.message);
    if (!gone) return fail(e instanceof FacebookError && e.kind === "other" ? `Facebook could not cancel it: ${e.message} It may already be posted; check your Page.` : explain(e, "Nothing was cancelled."));
  }
  const { error: saveError } = await sb.from("name_reels").update({
    fb_video_id: null, fb_permalink: null, fb_state: null, fb_scheduled_for: null, fb_error: null,
  }).eq("id", reelId);
  if (saveError) return fail(`Cancelled on Facebook, but the app could not record it: ${saveError.message}`);
  revalidatePath("/reels");
  // The worker removes a reel's video 2 days after it goes live, so a long-scheduled reel may have lost it already.
  if (!reel.video_path || reel.files_removed_at) return { ok: true, videoGone: true, message: VIDEO_GONE };
  return { ok: true };
}
