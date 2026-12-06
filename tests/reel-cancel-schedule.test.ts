import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeSupabase, isUpdate, op, type Query, type Respond } from "./helpers/fake-supabase";

let respond: Respond = () => undefined;
let fake = fakeSupabase((q) => respond(q));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => fake.client, getOwner: async () => ({ id: "owner" }) }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
const fb = vi.hoisted(() => ({ deleteVideo: vi.fn(async (_id: string) => {}) }));
vi.mock("@/lib/facebook/graph", async (real) => ({ ...(await real<typeof import("@/lib/facebook/graph")>()), graphClient: () => fb }));
const { FacebookError } = await import("@/lib/facebook/graph");
const { cancelReelScheduleAction } = await import("@/lib/actions/name-reels");

const REEL = "33333333-3333-4333-8333-333333333333";
let reel: Record<string, unknown>;

beforeEach(() => {
  Object.assign(process.env, { FACEBOOK_PAGE_ID: "111", FACEBOOK_PAGE_TOKEN: "tok", FACEBOOK_APP_SECRET: "sec" });
  fb.deleteVideo.mockReset();
  fb.deleteVideo.mockImplementation(async () => {});
  fake = fakeSupabase((q) => respond(q));
  reel = { id: REEL, fb_state: "scheduled", fb_video_id: "VID1", video_path: "video/r/v3.mp4", files_removed_at: null,
    fb_scheduled_for: new Date(Date.now() + 2 * 3600_000).toISOString() };
  respond = (q: Query) => (q.table === "name_reels" && isUpdate(q) ? { data: null } : q.table === "name_reels" ? { data: reel } : undefined);
});

const patch = () => fake.queries.filter((q) => isUpdate(q)).map((q) => op(q, "update")![1])[0];

describe("cancelReelScheduleAction", () => {
  it("deletes the video on Facebook, then clears every fb column so the reel is editable again", async () => {
    expect(await cancelReelScheduleAction(REEL)).toEqual({ ok: true });
    expect(fb.deleteVideo).toHaveBeenCalledWith("VID1");
    expect(patch()).toEqual({ fb_video_id: null, fb_permalink: null, fb_state: null, fb_scheduled_for: null, fb_error: null });
  });

  it("a scheduled reel whose video file was already cleaned up is still cancelled, with a plain message", async () => {
    reel.video_path = null;
    reel.files_removed_at = "2026-12-20T00:00:00Z";
    const r = await cancelReelScheduleAction(REEL);
    expect(r).toMatchObject({ ok: true, videoGone: true });
    expect((r as { message: string }).message).toMatch(/already cleaned up from storage.*delete this reel and make a new one/);
    expect(fb.deleteVideo).toHaveBeenCalledWith("VID1");
    expect(patch()).toMatchObject({ fb_state: null, fb_video_id: null });
  });

  it("a scheduled reel without a Facebook video id cannot be cancelled", async () => {
    reel.fb_video_id = null;
    expect(await cancelReelScheduleAction(REEL)).toMatchObject({ ok: false, error: "This reel is not scheduled on Facebook." });
    expect(fb.deleteVideo).not.toHaveBeenCalled();
  });

  it("only works for a scheduled reel", async () => {
    reel.fb_state = "published";
    expect(await cancelReelScheduleAction(REEL)).toMatchObject({ ok: false, error: "This reel is not scheduled on Facebook." });
    expect(fb.deleteVideo).not.toHaveBeenCalled();
  });

  it("refuses once the time has passed, or is less than a minute away (the server's clock): it is already on Facebook", async () => {
    for (const ms of [-3600_000, -1000, 30_000, 59_000]) {
      reel.fb_scheduled_for = new Date(Date.now() + ms).toISOString();
      expect(await cancelReelScheduleAction(REEL)).toEqual({ ok: false, error: "This reel's time has passed, so it is already on Facebook." });
    }
    expect(fb.deleteVideo).not.toHaveBeenCalled();
    expect(fake.queries.some((q) => isUpdate(q))).toBe(false);
    reel.fb_scheduled_for = new Date(Date.now() + 5 * 60_000).toISOString();
    expect(await cancelReelScheduleAction(REEL)).toEqual({ ok: true });
  });

  it("treats a video Facebook no longer has as already cancelled", async () => {
    fb.deleteVideo.mockRejectedValueOnce(new FacebookError("Unsupported delete request. Object does not exist", "other", 100));
    expect(await cancelReelScheduleAction(REEL)).toEqual({ ok: true });
    expect(patch()).toMatchObject({ fb_state: null });
  });

  it("any other Facebook failure leaves the reel scheduled", async () => {
    fb.deleteVideo.mockRejectedValueOnce(new FacebookError("Facebook did not answer (timed out).", "network"));
    expect(await cancelReelScheduleAction(REEL)).toMatchObject({ ok: false, error: expect.stringMatching(/Nothing was cancelled/) });
    expect(fake.queries.some((q) => isUpdate(q))).toBe(false);
  });
});
