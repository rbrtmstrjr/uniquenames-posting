import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeSupabase, isUpdate, op, type Query, type Respond } from "./helpers/fake-supabase";

// Settings > Reels: the ElevenLabs voice ID is saved with the rest, and before migration 026 the rest is still saved.
let respond: Respond = () => undefined;
let fake = fakeSupabase((q) => respond(q));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => fake.client, getOwner: async () => ({ id: "owner" }) }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
const { saveSettingsAction, retryVoiceSampleAction } = await import("@/lib/actions/settings");

const VOICE = "AbCdEf1234567890";
const form = { caption_template: "x {gender}", handle: "@unique_names", min_images: 9, max_images: 13, sound_on: true, caption_ai: true,
  title_font: "poppins", meaning_font: "poppins", mark_font: "poppins", title_size: 95, meaning_size: 37, mark_size: 21, text_position: "auto" as const };
const saved = () => fake.queries.filter((q) => q.table === "settings" && isUpdate(q)).map((q) => op(q, "update")![1] as Record<string, unknown>);

function world(settingsError?: (patch: Record<string, unknown>) => { message: string; code?: string } | null) {
  fake = fakeSupabase((q) => respond(q));
  respond = (q: Query) => (q.table === "settings" && isUpdate(q) ? { error: settingsError?.(op(q, "update")![1] as Record<string, unknown>) ?? null } : undefined);
}
beforeEach(() => world());

describe("Settings: names per reel (027)", () => {
  it("saves 15 to 30, or null for Random", async () => {
    for (const n of [15, 30, null]) {
      world();
      expect(await saveSettingsAction({ ...form, reel_name_count: n })).toEqual({ ok: true });
      expect(saved()[0]).toMatchObject({ reel_name_count: n });
    }
  });

  it.each([14, 31, 8, 20.5])("rejects %j", async (bad) => {
    expect(await saveSettingsAction({ ...form, reel_name_count: bad })).toEqual({ ok: false, error: "Pick 15 to 30 names per reel, or Random." });
    expect(saved()).toHaveLength(0);
  });

  it("does not touch it when the form does not send it", async () => {
    await saveSettingsAction(form);
    expect(saved()[0]).not.toHaveProperty("reel_name_count");
  });

  it("before 027 the rest is saved and the owner is told", async () => {
    world((p) => ("reel_name_count" in p ? { message: "Could not find the 'reel_name_count' column of 'settings' in the schema cache", code: "PGRST204" } : null));
    const r = await saveSettingsAction({ ...form, reel_name_count: 20 });
    expect(r).toMatchObject({ ok: false, error: expect.stringMatching(/027_reel_name_count\.sql/) });
    expect(saved()).toHaveLength(2);
    expect(saved()[1]).not.toHaveProperty("reel_name_count");
  });
});

describe("Settings: Reels voice", () => {
  it("saves the voice ID (trimmed)", async () => {
    expect(await saveSettingsAction({ ...form, elevenlabs_voice_id: ` ${VOICE} ` })).toEqual({ ok: true });
    expect(saved()[0]).toMatchObject({ elevenlabs_voice_id: VOICE });
  });

  it("a blank voice ID clears the voice", async () => {
    expect(await saveSettingsAction({ ...form, elevenlabs_voice_id: "  " })).toEqual({ ok: true });
    expect(saved()[0]).toMatchObject({ elevenlabs_voice_id: null });
  });

  it("does not touch the voice when the form does not send it", async () => {
    await saveSettingsAction(form);
    expect(saved()[0]).not.toHaveProperty("elevenlabs_voice_id");
  });

  it.each(["short", "has space 123456", "dash-dash-12345", "x".repeat(41)])("rejects %j", async (bad) => {
    const r = await saveSettingsAction({ ...form, elevenlabs_voice_id: bad });
    expect(r).toEqual({ ok: false, error: "The voice ID is 10 to 40 letters and numbers, with no spaces." });
    expect(saved()).toHaveLength(0);
  });

  it("a new voice clears a sample error left by another voice (guarded), so the PC makes the new sample", async () => {
    expect(await saveSettingsAction({ ...form, elevenlabs_voice_id: VOICE })).toEqual({ ok: true });
    const clear = fake.queries.filter((q) => q.table === "settings" && isUpdate(q))[1];
    expect(op(clear, "update")![1]).toEqual({ voice_sample_error: null, voice_sample_voice_id: null });
    expect(clear.ops).toContainEqual(["eq", "id", 1]);
    expect(clear.ops).toContainEqual(["not", "voice_sample_error", "is", null]);
    // the error of the voice saved now stays (its Try again asks again)
    expect(clear.ops).toContainEqual(["neq", "voice_sample_voice_id", VOICE]);
  });

  it("clearing the voice clears any sample error; a form without the voice clears nothing", async () => {
    await saveSettingsAction({ ...form, elevenlabs_voice_id: "" });
    const clear = fake.queries.filter((q) => q.table === "settings" && isUpdate(q))[1];
    expect(op(clear, "update")![1]).toEqual({ voice_sample_error: null, voice_sample_voice_id: null });
    expect(clear.ops.some((o) => o[0] === "neq")).toBe(false);
    world();
    await saveSettingsAction(form);
    expect(saved()).toHaveLength(1);
  });

  it("a failed clear is only logged: the settings are saved", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    world((p) => ("voice_sample_error" in p ? { message: "db down" } : null));
    expect(await saveSettingsAction({ ...form, elevenlabs_voice_id: VOICE })).toEqual({ ok: true });
    expect(spy).toHaveBeenCalled();
    spy.mockRestore();
  });

  it("Try again on the voice sample clears its mark so the PC makes it again", async () => {
    expect(await retryVoiceSampleAction()).toEqual({ ok: true });
    expect(saved()).toEqual([{ voice_sample_voice_id: null, voice_sample_error: null, voice_sample_claimed_at: null }]);
    world(() => ({ message: "db down" }));
    expect(await retryVoiceSampleAction()).toEqual({ ok: false, error: "db down" });
  });

  it("before 026 the rest is saved and the owner is told", async () => {
    world((p) => ("elevenlabs_voice_id" in p ? { message: "Could not find the 'elevenlabs_voice_id' column of 'settings' in the schema cache", code: "PGRST204" } : null));
    const r = await saveSettingsAction({ ...form, elevenlabs_voice_id: VOICE });
    expect(r).toMatchObject({ ok: false, error: expect.stringMatching(/026_name_reels\.sql/) });
    expect(saved()).toHaveLength(2);
    expect(saved()[1]).not.toHaveProperty("elevenlabs_voice_id");
  });
});
