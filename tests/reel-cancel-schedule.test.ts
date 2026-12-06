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
  reel = { id: REEL, fb_state: "scheduled", fb_video_id: "VID1" };
  respond = (q: Query) => (q.table === "name_reels" && isUpdate(q) ? { data: null } : q.table === "name_reels" ? { data: reel } : undefined);
});

const patch = () => fake.queries.filter((q) => isUpdate(q)).map((q) => op(q, "update")![1])[0];

describe("cancelReelScheduleAction", () => {
  it("deletes the video on Facebook, then clears every fb column so the reel is editable again", async () => {
    expect(await cancelReelScheduleAction(REEL)).toEqual({ ok: true });
    expect(fb.deleteVideo).toHaveBeenCalledWith("VID1");
    expect(patch()).toEqual({ fb_video_id: null, fb_permalink: null, fb_state: null, fb_scheduled_for: null, fb_error: null });
  });

  it("only works for a scheduled reel", async () => {
    reel.fb_state = "published";
    expect(await cancelReelScheduleAction(REEL)).toMatchObject({ ok: false, error: "This reel is not scheduled on Facebook." });
    expect(fb.deleteVideo).not.toHaveBeenCalled();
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
