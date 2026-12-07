// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { TEXT_SETTINGS_DEFAULTS, type SettingsRow } from "@/lib/db/types";
import { polyfillRadix } from "./helpers/radix-jsdom";

const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn(), refresh }) }));
vi.mock("@/lib/realtime/signed-urls", () => ({ useSignedUrls: () => (p?: string | null) => (p ? `https://signed.example/${p}` : undefined) }));
vi.mock("@/components/shell/theme-toggle", () => ({ ThemeToggle: () => null }));
vi.mock("@/lib/supabase/client", () => ({ createClient: () => ({ auth: { signOut: vi.fn() } }) }));
const { callAction, saveSettingsAction, retryVoiceSampleAction } = vi.hoisted(() => ({
  callAction: vi.fn(async (fn: () => Promise<unknown>) => { await fn(); return { ok: true }; }),
  saveSettingsAction: vi.fn(async (_s: unknown) => ({ ok: true })),
  retryVoiceSampleAction: vi.fn(async () => ({ ok: true })),
}));
vi.mock("@/lib/actions/settings", () => ({ saveSettingsAction, retryVoiceSampleAction }));
vi.mock("@/lib/actions/call", () => ({ callAction }));
const { SettingsForm } = await import("@/components/settings/settings-form");

beforeAll(polyfillRadix);
afterEach(() => { cleanup(); callAction.mockClear(); saveSettingsAction.mockClear(); });
/** What the last Save sent to the server action. */
const captured = async () => { await Promise.resolve(); return saveSettingsAction.mock.calls.at(-1)?.[0]; };

const initial = { id: 1, caption_template: "Unique {gender} names", hashtags: "#babynames", handle: "@unique_names", min_images: 9, max_images: 13, width: 1080, height: 1350, sound_on: true, ...TEXT_SETTINGS_DEFAULTS, updated_at: "" } satisfies SettingsRow;

describe("SettingsForm (shadcn controls)", () => {
  it("has no native checkbox, number input, raw input or textarea outside shadcn", () => {
    const { container } = render(<SettingsForm initial={initial} />);
    expect(container.querySelector("input[type=checkbox], input[type=number]")).toBeNull();
    for (const el of container.querySelectorAll("input, textarea")) expect(el.getAttribute("data-slot")).toMatch(/^(input|textarea)$/);
  });

  it("chime is a Switch that toggles", () => {
    render(<SettingsForm initial={initial} />);
    const sw = screen.getByRole("switch", { name: /Chime when a post is ready/ });
    expect(sw.getAttribute("aria-checked")).toBe("true");
    fireEvent.click(sw);
    expect(sw.getAttribute("aria-checked")).toBe("false");
  });

  it("'Write captions with AI' is a Switch; undefined (migration not run) shows on; it is sent on Save", () => {
    const { caption_ai: _drop, ...legacy } = initial;
    void _drop;
    render(<SettingsForm initial={legacy as SettingsRow} />);
    const sw = screen.getByRole("switch", { name: /Write captions with AI/ });
    expect(sw.getAttribute("aria-checked")).toBe("true");
    expect(screen.getByText(/Fallback caption/)).toBeTruthy();
    fireEvent.click(sw);
    expect(sw.getAttribute("aria-checked")).toBe("false");
    fireEvent.click(screen.getByRole("button", { name: "Save settings" }));
    expect(callAction).toHaveBeenCalledTimes(1);
  });

  it("card text: no font Selects (fonts are picked per post on Today); the preview uses the last-used fonts", () => {
    render(<SettingsForm initial={{ ...initial, title_font: "playfair", meaning_font: "lora" }} />);
    // the only Select is Settings > Reels "Names per reel"
    expect(screen.queryAllByRole("combobox").map((c) => c.getAttribute("aria-labelledby"))).toEqual(["reel-name-count-label"]);
    expect(screen.getByText(/Fonts are chosen per post on Today/)).toBeTruthy();
    expect(screen.getByText(/Playfair Display · Lora · Poppins/)).toBeTruthy();
    expect(document.querySelector("link[href*='fonts.googleapis.com']")).toBeTruthy();
  });

  it("card text: size sliders with px labels and the spec ranges", () => {
    render(<SettingsForm initial={initial} />);
    const title = screen.getByRole("slider", { name: "Name size" });
    expect([title.getAttribute("aria-valuemin"), title.getAttribute("aria-valuemax"), title.getAttribute("aria-valuenow")]).toEqual(["40", "180", "95"]);
    const mark = screen.getByRole("slider", { name: "Watermark size" });
    expect([mark.getAttribute("aria-valuemin"), mark.getAttribute("aria-valuemax")]).toEqual(["12", "48"]);
    expect(screen.getByRole("slider", { name: "Meaning size" }).getAttribute("aria-valuemax")).toBe("90");
    fireEvent.keyDown(title, { key: "ArrowRight" });
    expect(screen.getByText("96 px")).toBeTruthy();
  });

  it("card text: Auto + 9 spots in one group; picking one moves the preview; Save sends the text settings", async () => {
    render(<SettingsForm initial={initial} />);
    const group = screen.getByRole("radiogroup", { name: "Text position" });
    expect(group.querySelectorAll("[data-slot=toggle-group-item]")).toHaveLength(10);
    expect(screen.getByRole("radio", { name: /Auto/ }).getAttribute("aria-checked")).toBe("true");
    fireEvent.click(screen.getByRole("radio", { name: "Bottom right" }));
    expect(screen.getByRole("radio", { name: "Bottom right" }).getAttribute("aria-checked")).toBe("true");
    expect(screen.getByRole("img", { name: /bottom right/ })).toBeTruthy();
    expect(screen.getAllByText(/Re-stamp with current text settings/).length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole("button", { name: "Save settings" }));
    expect(callAction).toHaveBeenCalledTimes(1);
    expect(await captured()).toMatchObject({ text_position: "bottom-right", title_font: "poppins", title_size: 95, mark_size: 21 });
  });

  it("card text: before migration 002 (no text columns) the defaults show", () => {
    const legacy = Object.fromEntries(Object.entries(initial).filter(([k]) => !/_font$|_size$|text_position/.test(k))) as unknown as SettingsRow;
    render(<SettingsForm initial={legacy} />);
    expect(screen.getByText(/Poppins · Poppins · Poppins/)).toBeTruthy();
    expect(screen.getByRole("slider", { name: "Meaning size" }).getAttribute("aria-valuenow")).toBe("37");
    expect(screen.getByRole("radio", { name: /Auto/ }).getAttribute("aria-checked")).toBe("true");
  });

  it("card counts are sliders with value labels; fewest above most blocks Save", () => {
    render(<SettingsForm initial={{ ...initial, min_images: 13, max_images: 13 }} />);
    const fewest = screen.getByRole("slider", { name: "Fewest cards (Auto)" });
    const most = screen.getByRole("slider", { name: "Most cards (Auto)" });
    expect(fewest.getAttribute("aria-valuenow")).toBe("13");
    expect(most.getAttribute("aria-valuemax")).toBe("30");
    fireEvent.keyDown(fewest, { key: "ArrowRight" });
    expect(fewest.getAttribute("aria-valuenow")).toBe("14");
    expect(screen.getByRole("alert").textContent).toMatch(/min card count cannot be above the max/);
    expect((screen.getByRole("button", { name: "Save settings" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.keyDown(most, { key: "ArrowRight" });
    fireEvent.keyDown(most, { key: "ArrowRight" });
    expect(screen.queryByRole("alert")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Save settings" }));
    expect(callAction).toHaveBeenCalledTimes(1);
  });

  it("none of the old Reels sections (the Reels panel is the new voice one); a database before 025 (reel columns still there) never gets them sent on Save", async () => {
    const before025 = { ...initial, reel_max_images: 20, reel_voice_id: "gacrux", reel_speed: 1.05, reel_music: true, reel_music_volume: 18, reel_theme_id: "crayon", reel_labels: true } as SettingsRow;
    render(<SettingsForm initial={before025} />);
    expect(screen.queryByText(/images per reel|step labels|reel speed|reel music/i)).toBeNull();
    expect(screen.queryByRole("slider", { name: "Images per reel" })).toBeNull();
    expect(screen.queryByRole("switch", { name: "On-screen step labels" })).toBeNull();
    expect(screen.getAllByRole("slider").map((s) => s.getAttribute("aria-label"))).toEqual(["Fewest cards (Auto)", "Most cards (Auto)", "Name size", "Meaning size", "Watermark size"]);
    fireEvent.click(screen.getByRole("button", { name: "Save settings" }));
    const sent = await captured() as Record<string, unknown>;
    expect(Object.keys(sent).filter((k) => k.startsWith("reel_"))).toEqual([]);
    expect(sent).toMatchObject({ caption_template: "Unique {gender} names", handle: "@unique_names", min_images: 9, max_images: 13, sound_on: true });
  });
});

describe("SettingsForm hashtags (009)", () => {
  const with009 = { ...initial, hashtags_always: "#uniquenames", hashtag_pool: "#babynames #babygirlnames #babyboynames #momlife" };

  it("Always + Pool fields replace the single Hashtags field; the help says ≤ 4 per post, rotated", () => {
    render(<SettingsForm initial={with009} />);
    expect((screen.getByRole("textbox", { name: /Always/ }) as HTMLInputElement).value).toBe("#uniquenames");
    expect((screen.getByRole("textbox", { name: /Pool/ }) as HTMLTextAreaElement).value).toContain("#momlife");
    expect(screen.queryByRole("textbox", { name: /^Hashtags$/ })).toBeNull();
    expect(screen.getByText(/At most 4 hashtags per post/)).toBeTruthy();
  });

  it("the fallback preview shows the template + the always-tag + 2 pool tags (no boy tag on the girl preview)", () => {
    render(<SettingsForm initial={with009} />);
    expect(screen.getByText(/Fallback preview/).parentElement!.textContent).toContain("Unique girl names\n\n#uniquenames #babynames #babygirlnames");
  });

  it("edits are sent on Save; a bait tag blocks Save with a clear message", async () => {
    render(<SettingsForm initial={with009} />);
    const pool = screen.getByRole("textbox", { name: /Pool/ });
    fireEvent.change(pool, { target: { value: "#babynames #fyp #momlife" } });
    expect(screen.getByRole("alert").textContent).toMatch(/#fyp.*bait/);
    expect((screen.getByRole("button", { name: "Save settings" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(pool, { target: { value: "#babynames #newmom #momlife" } });
    fireEvent.click(screen.getByRole("button", { name: "Save settings" }));
    expect(await captured()).toMatchObject({ hashtags_always: "#uniquenames", hashtag_pool: "#babynames #newmom #momlife" });
  });

  it("before 009: the fields show what posts use (old tags merged into the default pool), are read-only, are not sent, and say to run 009", async () => {
    render(<SettingsForm initial={{ ...initial, hashtags: "#parenting #fypシ" }} />);
    const pool = screen.getByRole("textbox", { name: /Pool/ }) as HTMLTextAreaElement;
    expect(pool.value).toMatch(/^#babynames .* #parenting$/);
    expect(pool.disabled).toBe(true);
    expect(screen.getByText(/009_captions\.sql/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Save settings" }));
    const sent = await captured();
    expect(sent).not.toHaveProperty("hashtag_pool");
    expect(sent).not.toHaveProperty("hashtags_always");
  });
});

describe("SettingsForm: closing card", () => {
  it("before 010: shown with the default messages, disabled, never sent", async () => {
    render(<SettingsForm initial={initial} />);
    const sw = screen.getByRole("switch", { name: /Add a closing card to every post/ });
    expect(sw.hasAttribute("disabled")).toBe(true);
    expect(screen.getByText(/010_cta_card\.sql/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Save settings" }));
    const sent = await captured();
    expect(sent).not.toHaveProperty("cta_enabled");
    expect(sent).not.toHaveProperty("cta_messages");
  });

  it("after 010: the switch and the messages are sent; a bad message blocks Save", async () => {
    render(<SettingsForm initial={{ ...initial, cta_enabled: true, cta_messages: "Follow for more / baby name ideas." }} />);
    const sw = screen.getByRole("switch", { name: /Add a closing card to every post/ });
    fireEvent.click(sw);
    const box = screen.getByDisplayValue("Follow for more / baby name ideas.");
    fireEvent.change(box, { target: { value: "Follow us / every day\nMore {gender} names" } });
    fireEvent.click(screen.getByRole("button", { name: "Save settings" }));
    expect(await captured()).toMatchObject({ cta_enabled: false, cta_messages: "Follow us / every day\nMore {gender} names" });
    fireEvent.change(box, { target: { value: "a / b / c / d" } });
    expect(screen.getByRole("alert").textContent).toMatch(/3 lines/);
  });
});

describe("SettingsForm: front card", () => {
  it("only on a pack that makes front cards", () => {
    render(<SettingsForm initial={{ ...initial, cover_enabled: true }} />);
    expect(screen.queryByRole("switch", { name: /Add a front card to every post/ })).toBeNull();
  });

  it("before 023: shown on, disabled, with the migration to run; never sent", async () => {
    render(<SettingsForm initial={initial} frontCard />);
    const sw = screen.getByRole("switch", { name: /Add a front card to every post/ });
    expect(sw.getAttribute("aria-checked")).toBe("true");
    expect(sw.hasAttribute("disabled")).toBe(true);
    expect(screen.getByText(/023_front_card\.sql/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Save settings" }));
    expect(await captured()).not.toHaveProperty("cover_enabled");
  });

  it("after 023: the switch is sent", async () => {
    render(<SettingsForm initial={{ ...initial, cover_enabled: true }} frontCard />);
    fireEvent.click(screen.getByRole("switch", { name: /Add a front card to every post/ }));
    fireEvent.click(screen.getByRole("button", { name: "Save settings" }));
    expect(await captured()).toMatchObject({ cover_enabled: false });
  });
});


describe("SettingsForm: names per reel (027)", () => {
  const select = () => screen.getByRole("combobox", { name: "Names per reel" }) as HTMLButtonElement;
  const save = () => screen.getByRole("button", { name: "Save settings" }) as HTMLButtonElement;

  it("shows Random (15 to 30) when none is saved, and Save sends null", async () => {
    render(<SettingsForm initial={{ ...initial, reel_name_count: null }} />);
    expect(select().textContent).toContain("Random (15 to 30)");
    expect(select().disabled).toBe(false);
    fireEvent.click(save());
    expect(await captured()).toMatchObject({ reel_name_count: null });
  });

  it("shows a saved count and sends it back", async () => {
    render(<SettingsForm initial={{ ...initial, reel_name_count: 24 }} />);
    expect(select().textContent).toContain("24 names");
    fireEvent.click(save());
    expect(await captured()).toMatchObject({ reel_name_count: 24 });
  });

  it("before 027: disabled, with the migration to run; never sent", async () => {
    render(<SettingsForm initial={initial} />);
    expect(select().disabled).toBe(true);
    expect(screen.getByText(/027_reel_name_count\.sql/)).toBeTruthy();
    fireEvent.click(save());
    expect(await captured()).not.toHaveProperty("reel_name_count");
  });
});

describe("SettingsForm: Reels voice", () => {
  const VOICE = "AbCdEf1234567890";
  const box = () => screen.getByRole("textbox", { name: "ElevenLabs voice ID" }) as HTMLInputElement;
  const save = () => screen.getByRole("button", { name: "Save settings" }) as HTMLButtonElement;

  it("has the voice ID box, the voice library link and the key note", () => {
    render(<SettingsForm initial={{ ...initial, elevenlabs_voice_id: null }} />);
    expect(box().value).toBe("");
    expect(screen.getByRole("link", { name: /voice library/ }).getAttribute("href")).toBe("https://elevenlabs.io/app/voice-library");
    expect(screen.getByText("Your ElevenLabs key goes in worker.env on your PC, never here.")).toBeTruthy();
  });

  it("checks the voice ID (10 to 40 letters and numbers) and blocks Save until it is right", () => {
    render(<SettingsForm initial={{ ...initial, elevenlabs_voice_id: null }} />);
    fireEvent.change(box(), { target: { value: "short" } });
    expect(screen.getAllByText(/The voice ID is 10 to 40 letters and numbers/).length).toBeGreaterThan(0);
    expect(save().disabled).toBe(true);
    fireEvent.change(box(), { target: { value: "has space 123456" } });
    expect(save().disabled).toBe(true);
    fireEvent.change(box(), { target: { value: VOICE } });
    expect(screen.queryByText(/The voice ID is 10 to 40/)).toBeNull();
    expect(save().disabled).toBe(false);
  });

  it("Save sends elevenlabs_voice_id", async () => {
    render(<SettingsForm initial={{ ...initial, elevenlabs_voice_id: null }} />);
    fireEvent.change(box(), { target: { value: VOICE } });
    fireEvent.click(save());
    expect(await captured()).toMatchObject({ elevenlabs_voice_id: VOICE });
  });

  it("before 026: disabled, with the migration to run; never sent", async () => {
    render(<SettingsForm initial={initial} />);
    expect(box().disabled).toBe(true);
    expect(screen.getByText(/026_name_reels\.sql/)).toBeTruthy();
    fireEvent.click(save());
    expect(await captured()).not.toHaveProperty("elevenlabs_voice_id");
  });

  it("Play sample plays the signed sample once it is for the saved voice", () => {
    const { container } = render(<SettingsForm initial={{ ...initial, elevenlabs_voice_id: VOICE, voice_sample_path: "samples/s.mp3", voice_sample_voice_id: VOICE }} />);
    expect((screen.getByRole("button", { name: "Play sample" }) as HTMLButtonElement).disabled).toBe(false);
    expect(container.querySelector("audio")!.getAttribute("src")).toBe("https://signed.example/samples/s.mp3");
    expect(screen.queryByText(/Your PC is making a sample/)).toBeNull();
  });

  it("while the sample is for another voice (or none), it says the PC is making one", () => {
    const { rerender } = render(<SettingsForm initial={{ ...initial, elevenlabs_voice_id: VOICE, voice_sample_path: "samples/old.mp3", voice_sample_voice_id: "OtherVoice123456" }} />);
    expect(screen.getByText("Your PC is making a sample… (it needs the worker running)")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Play sample" })).toBeNull();
    rerender(<SettingsForm initial={{ ...initial, elevenlabs_voice_id: VOICE, voice_sample_path: null, voice_sample_voice_id: null }} />);
    expect(screen.getByText(/Your PC is making a sample/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Check again" }));
    expect(refresh).toHaveBeenCalled();
  });

  it("a sample the PC could not make shows why, and Try again asks the PC again", async () => {
    refresh.mockClear();
    const failed = { ...initial, elevenlabs_voice_id: VOICE, voice_sample_path: null, voice_sample_voice_id: VOICE, voice_sample_error: "ElevenLabs: voice not found. Check the voice ID in Settings > Reels." };
    const { rerender } = render(<SettingsForm initial={failed} />);
    expect(screen.getByRole("alert").textContent).toBe("Your PC couldn't make a sample: ElevenLabs: voice not found. Check the voice ID in Settings > Reels.");
    expect(screen.queryByText(/Your PC is making a sample/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(retryVoiceSampleAction).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(refresh).toHaveBeenCalled());
    // until the refresh comes back the PC is shown making it; the refreshed settings (mark cleared) say the same
    expect(await screen.findByText(/Your PC is making a sample/)).toBeTruthy();
    rerender(<SettingsForm initial={{ ...failed, voice_sample_voice_id: null, voice_sample_error: null }} />);
    expect(screen.getByText(/Your PC is making a sample/)).toBeTruthy();
    // a new failure that comes back later shows again
    rerender(<SettingsForm initial={{ ...failed, voice_sample_error: "ElevenLabs is not answering. Try again later." }} />);
    expect(screen.getByRole("alert").textContent).toMatch(/not answering/);
  });

  it("an error from a sample of another voice is not shown (the PC is making the new one)", () => {
    render(<SettingsForm initial={{ ...initial, elevenlabs_voice_id: VOICE, voice_sample_path: null, voice_sample_voice_id: "OtherVoice123456", voice_sample_error: "old error" }} />);
    expect(screen.queryByText(/old error/)).toBeNull();
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
    expect(screen.getByText(/Your PC is making a sample/)).toBeTruthy();
  });
});
