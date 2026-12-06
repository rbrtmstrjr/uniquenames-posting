import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeSupabase, isUpdate, op, type Query, type Respond } from "./helpers/fake-supabase";

vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
const fb = vi.hoisted(() => ({
  startReel: vi.fn(async () => ({ videoId: "VID1", uploadUrl: "https://rupload.example/VID1" })),
  uploadReelFromUrl: vi.fn(async (_id: string, _url: string) => {}),
  finishReel: vi.fn(async (_o: { videoId: string; description: string; scheduledAt?: Date }) => {}),
}));
vi.mock("@/lib/facebook/graph", async (real) => ({ ...(await real<typeof import("@/lib/facebook/graph")>()), graphClient: () => fb }));
const { FacebookError } = await import("@/lib/facebook/graph");
const { publishReel } = await import("@/lib/facebook/publish-reel");

const REEL = "33333333-3333-4333-8333-333333333333";
const KEYS = { FACEBOOK_PAGE_ID: "111", FACEBOOK_PAGE_TOKEN: "tok", FACEBOOK_APP_SECRET: "sec" };
const HOUR = 3600_000;

let reel: Record<string, unknown>;
let lockTaken: boolean;
let fake = fakeSupabase(() => undefined);
let respond: Respond = () => undefined;
const sb = () => fake.client as never;
const updates = () => fake.queries.filter((q) => q.table === "name_reels" && isUpdate(q)).map((q) => ({ patch: op(q, "update")![1] as Record<string, unknown>, q }));
const lastPatch = () => updates().at(-1)!.patch;

beforeEach(() => {
  Object.assign(process.env, KEYS);
  for (const f of Object.values(fb)) f.mockClear();
  fb.startReel.mockImplementation(async () => ({ videoId: "VID1", uploadUrl: "u" }));
  fb.uploadReelFromUrl.mockImplementation(async () => {});
  fb.finishReel.mockImplementation(async () => {});
  fake = fakeSupabase((q) => respond(q));
  reel = { id: REEL, status: "ready", video_path: "video/r/v3.mp4", caption: "Old. #a", caption_style: "story", fb_state: null, fb_attempt_at: null };
  lockTaken = true;
  respond = (q: Query) => {
    if (q.table === "name_reels" && isUpdate(q) && op(q, "or")) return { data: lockTaken ? [{ id: REEL }] : [] };
    if (q.table === "name_reels" && isUpdate(q) && op(q, "select")) return { data: [{ id: REEL }] };
    if (q.table === "name_reels" && isUpdate(q)) return { data: null };
    if (q.table === "name_reels") return { data: reel };
    return undefined;
  };
});

describe("publishReel", () => {
  it("is refused when the reel is not ready or has no video, and nothing is sent", async () => {
    reel.status = "making";
    expect(await publishReel(sb(), REEL, { caption: "x" })).toMatchObject({ ok: false, errorKind: "invalid" });
    reel = { ...reel, status: "ready", video_path: null };
    expect(await publishReel(sb(), REEL, { caption: "x" })).toMatchObject({ ok: false, errorKind: "invalid" });
    expect(fb.startReel).not.toHaveBeenCalled();
    expect(updates()).toHaveLength(0);
  });

  it("refuses without the Facebook keys, a bad id, a reel already on Facebook", async () => {
    expect(await publishReel(sb(), "nope", { caption: "x" })).toMatchObject({ ok: false, errorKind: "invalid" });
    reel.fb_state = "scheduled";
    expect(await publishReel(sb(), REEL, { caption: "x" })).toMatchObject({ ok: false, error: "This reel is already on Facebook." });
    for (const k of Object.keys(KEYS)) delete process.env[k];
    expect(await publishReel(sb(), REEL, { caption: "x" })).toMatchObject({ ok: false, errorKind: "not_connected" });
  });

  it("the lock stops a double publish: nothing is sent when another tap already took it", async () => {
    lockTaken = false;
    reel.fb_state = "publishing";
    const r = await publishReel(sb(), REEL, { caption: "Old. #a" });
    expect(r).toMatchObject({ ok: false, errorKind: "invalid" });
    expect((r as { error: string }).error).toMatch(/may already be on Facebook/);
    expect(fb.startReel).not.toHaveBeenCalled();
    const lock = fake.queries.find((q) => op(q, "or"))!;
    expect(op(lock, "or")![1]).toBe("fb_state.is.null,fb_state.eq.failed");
  });

  it("the lock also needs the reel still ready with the video that was read (an edit in another tab clears it)", async () => {
    await publishReel(sb(), REEL, { caption: "Old. #a" });
    const lock = fake.queries.find((q) => op(q, "or"))!;
    expect(lock.ops.filter((o) => o[0] === "eq")).toEqual([["eq", "id", REEL], ["eq", "status", "ready"], ["eq", "video_path", "video/r/v3.mp4"]]);
  });

  it("a reel being made again in another tab is not posted, and says so", async () => {
    lockTaken = false;
    let reads = 0;
    const inner = respond;
    respond = (q: Query) => (q.table === "name_reels" && !isUpdate(q) && reads++ > 0 ? { data: { ...reel, status: "making", video_path: null } } : inner(q));
    const r = await publishReel(sb(), REEL, { caption: "Old. #a" });
    expect(r).toMatchObject({ ok: false, errorKind: "invalid", error: "This reel was just changed, so its video is being made again. Wait for the new video, then post." });
    expect(fb.startReel).not.toHaveBeenCalled();
  });

  it("a reel another tab just posted says it is already on Facebook", async () => {
    lockTaken = false;
    let reads = 0;
    const inner = respond;
    respond = (q: Query) => (q.table === "name_reels" && !isUpdate(q) && reads++ > 0 ? { data: { ...reel, fb_state: "published" } } : inner(q));
    expect(await publishReel(sb(), REEL, { caption: "Old. #a" })).toMatchObject({ ok: false, error: "This reel is already on Facebook." });
    expect(fb.startReel).not.toHaveBeenCalled();
  });

  it("Retry anyway also locks from unsure and a stale publishing", async () => {
    await publishReel(sb(), REEL, { caption: "Old. #a", retryUnsure: true });
    const lock = fake.queries.find((q) => op(q, "or"))!;
    expect(String(op(lock, "or")![1])).toMatch(/fb_state\.eq\.unsure,and\(fb_state\.eq\.publishing,fb_attempt_at\.lt\./);
  });

  it("post now: start, upload from a signed link (TTL 3600), finish published, then saves every fb column", async () => {
    const r = await publishReel(sb(), REEL, { caption: "Old. #a" });
    expect(r).toEqual({ ok: true, state: "published", permalink: "https://www.facebook.com/reel/VID1", scheduledFor: null });
    expect(fake.queries.some((q) => q.table === "storage:name-reels")).toBe(false); // signed links are not table queries
    expect(fb.uploadReelFromUrl).toHaveBeenCalledWith("VID1", "https://signed.example/name-reels/video/r/v3.mp4");
    expect(fb.finishReel).toHaveBeenCalledWith({ videoId: "VID1", description: "Old. #a", scheduledAt: undefined });
    expect(lastPatch()).toMatchObject({
      fb_video_id: "VID1", fb_permalink: "https://www.facebook.com/reel/VID1", fb_state: "published", fb_scheduled_for: null, fb_error: null,
    });
    expect(typeof lastPatch().fb_attempt_at).toBe("string");
    expect(updates()[0].patch).toMatchObject({ fb_state: "publishing", fb_error: null });
  });

  it("schedule: finish gets the time, and the reel is saved as scheduled for it", async () => {
    const at = new Date(Date.now() + 48 * HOUR).toISOString();
    const r = await publishReel(sb(), REEL, { caption: "Old. #a", scheduledAt: at });
    expect(r).toMatchObject({ ok: true, state: "scheduled", scheduledFor: at });
    expect(fb.finishReel.mock.calls[0][0].scheduledAt).toEqual(new Date(at));
    expect(lastPatch()).toMatchObject({ fb_video_id: "VID1", fb_state: "scheduled", fb_scheduled_for: at, fb_error: null });
  });

  it("a network error at finish is unsure (never retried by itself)", async () => {
    fb.finishReel.mockRejectedValueOnce(new FacebookError("Facebook did not answer (timed out).", "network"));
    const r = await publishReel(sb(), REEL, { caption: "Old. #a" });
    expect(r).toMatchObject({ ok: false, errorKind: "unsure" });
    expect(lastPatch()).toMatchObject({ fb_state: "unsure" });
    expect(String(lastPatch().fb_error)).toMatch(/may or may not be on your Page/);
    expect(lastPatch().fb_video_id).toBe("VID1");
  });

  it("when the failure cannot be recorded, it says so and not to post again yet", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    fb.finishReel.mockRejectedValueOnce(new FacebookError("Facebook did not answer (timed out).", "network"));
    const inner = respond;
    respond = (q: Query) => (q.table === "name_reels" && isUpdate(q) && !op(q, "or") && "fb_error" in (op(q, "update")![1] as object) && (op(q, "update")![1] as { fb_state?: string }).fb_state === "unsure"
      ? { error: { message: "db down" } } : inner(q));
    const r = await publishReel(sb(), REEL, { caption: "Old. #a" });
    expect(r).toMatchObject({ ok: false, errorKind: "db" });
    expect((r as { error: string }).error).toMatch(/don't post this reel again yet/);
    expect(spy).toHaveBeenCalled();
    spy.mockRestore();
  });

  it("another error at finish, or at start or upload, is failed with Facebook's message", async () => {
    fb.finishReel.mockRejectedValueOnce(new FacebookError("Video too long", "other", 100));
    let r = await publishReel(sb(), REEL, { caption: "Old. #a" });
    expect(r).toMatchObject({ ok: false, errorKind: "other", error: "Facebook refused: Video too long Nothing was posted." });
    expect(lastPatch()).toMatchObject({ fb_state: "failed", fb_error: "Facebook refused: Video too long Nothing was posted." });
    fb.uploadReelFromUrl.mockRejectedValueOnce(new FacebookError("Facebook did not answer (timed out).", "network"));
    r = await publishReel(sb(), REEL, { caption: "Old. #a" });
    expect(r).toMatchObject({ ok: false, errorKind: "network" });
    expect(lastPatch()).toMatchObject({ fb_state: "failed" });
    expect(fb.finishReel).toHaveBeenCalledTimes(1);
  });

  it("saves a changed caption first (with its hashtags), before anything is sent", async () => {
    await publishReel(sb(), REEL, { caption: "New words. #b #c" });
    const first = updates()[0].patch;
    expect(first).toMatchObject({ caption: "New words. #b #c", hashtag_set: "#b #c", caption_style: null });
    expect(updates()[1].patch).toMatchObject({ fb_state: "publishing" });
    expect(fb.finishReel.mock.calls[0][0].description).toBe("New words. #b #c");
  });

  it("does not rewrite an unchanged caption", async () => {
    await publishReel(sb(), REEL, { caption: "Old. #a" });
    expect(updates().some((u) => "caption" in u.patch)).toBe(false);
  });

  it("refuses too soon and too late with the texts posts use, and sends nothing", async () => {
    const soon = await publishReel(sb(), REEL, { caption: "x", scheduledAt: new Date(Date.now() + 5 * 60_000).toISOString() });
    expect(soon).toMatchObject({ ok: false, error: "Pick a time at least 15 minutes from now.", errorKind: "invalid" });
    const late = await publishReel(sb(), REEL, { caption: "x", scheduledAt: new Date(Date.now() + 40 * 24 * HOUR).toISOString() });
    expect(late).toMatchObject({ ok: false, error: "Facebook schedules up to 29 days ahead. Pick an earlier date.", errorKind: "invalid" });
    expect(await publishReel(sb(), REEL, { caption: "x", scheduledAt: "not a date" })).toMatchObject({ ok: false, error: "Pick a valid date and time." });
    expect(updates()).toHaveLength(0);
    expect(fb.startReel).not.toHaveBeenCalled();
  });

  it("a failed signed link is failed, not sent", async () => {
    respond = ((inner) => (q: Query) => (q.table === "storage:name-reels" ? { error: { message: "no such file" } } : inner(q)))(respond);
    const r = await publishReel(sb(), REEL, { caption: "Old. #a" });
    expect(r).toMatchObject({ ok: false });
    expect(fb.startReel).not.toHaveBeenCalled();
    expect(lastPatch()).toMatchObject({ fb_state: "failed" });
  });

  it("asks for the signed link with a one hour life", async () => {
    const seen: unknown[][] = [];
    respond = ((inner) => (q: Query) => { if (q.table === "storage:name-reels") seen.push(q.ops[0]); return inner(q); })(respond);
    await publishReel(sb(), REEL, { caption: "Old. #a" });
    expect(seen[0]).toEqual(["createSignedUrls", ["video/r/v3.mp4"], 3600]);
  });
});
