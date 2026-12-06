// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { NameReelRow, NameReelSlideRow } from "@/lib/db/types";
import { polyfillRadix } from "./helpers/radix-jsdom";

const push = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));
vi.mock("next/link", () => ({ default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a> }));
const toast = vi.hoisted(() => ({ error: vi.fn(), success: vi.fn() }));
vi.mock("sonner", () => ({ toast }));
vi.mock("@/lib/supabase/client", () => ({ createClient: () => ({}) }));
// Rows stay as the server handed them (no realtime socket in a test).
vi.mock("@/lib/realtime/use-table", () => ({ useRealtimeRows: (_t: string, initial: unknown[]) => [initial, vi.fn()] }));
vi.mock("@/lib/realtime/signed-urls", () => ({ useSignedUrls: () => (p?: string | null) => (p ? `https://signed.example/${p}` : undefined) }));
const A = vi.hoisted(() => ({
  retryReelAction: vi.fn(async (_id: string) => ({ ok: true as const })),
  deleteReelAction: vi.fn(async (_id: string) => ({ ok: true as const })),
  setSayAsAction: vi.fn(async (_id: string, _s: string | null) => ({ ok: true as const })),
  swapReelNameAction: vi.fn(async (_id: string) => ({ ok: true as const })),
  remakeReelPhotoAction: vi.fn(async (_id: string) => ({ ok: true as const })),
  saveReelCaptionAction: vi.fn(async (_id: string, _c: string) => ({ ok: true as const })),
  publishReelAction: vi.fn(async (_id: string, _i: unknown) => ({ ok: true as const, state: "published" as const, permalink: null, scheduledFor: null })),
  cancelReelScheduleAction: vi.fn(async (_id: string) => ({ ok: true as const })),
  rewriteReelCaptionAction: vi.fn(async (_id: string) => ({ ok: true as const, caption: "A new caption. #x" })),
}));
vi.mock("@/lib/actions/name-reels", () => A);
const { ReelDetail } = await import("@/components/name-reels/reel-detail");
const { SWAPPED, SWAP_WAIT } = await import("@/components/name-reels/slide-row");

beforeAll(polyfillRadix);
afterEach(() => { cleanup(); push.mockClear(); Object.values(A).forEach((f) => f.mockClear()); });

const reel = (o: Partial<NameReelRow> = {}): NameReelRow => ({
  id: "reel-1", created_at: "2026-12-06T02:00:00Z", updated_at: "", gender: "girl", style: "single", letter: null, name_theme: null,
  title: "Unique baby girl names", follow_line: "Follow us.", theme_id: "t", subject_age: "random", voice_id: "V", status: "making", version: 1,
  claimed_at: null, attempts: 0, error: null, music_path: null, music_seed: 1, video_path: null, video_seconds: null, pc_path: null,
  caption: "Old caption. #a", caption_style: "story", hashtag_set: "#a", fb_video_id: null, fb_permalink: null, fb_state: null,
  fb_scheduled_for: null, fb_attempt_at: null, fb_error: null, files_removed_at: null, ...o,
});
const slides = (o: (i: number) => Partial<NameReelSlideRow> = () => ({})): NameReelSlideRow[] => Array.from({ length: 10 }, (_, i) => ({
  id: `s${i}`, reel_id: "reel-1", position: i, kind: i === 0 ? "hook" : i === 9 ? "closing" : "name", name_id: i && i < 9 ? `n${i}` : null,
  name: i && i < 9 ? `Name${i}` : null, meaning: i && i < 9 ? `meaning ${i}` : null, say_as: null, spoken: `line ${i}`, prompt: "p", seed: i, shot: null, version: 1,
  photo_path: null, voice_path: null, voice_seconds: null, voice_key: null, updated_at: "", ...o(i),
} as NameReelSlideRow));

describe("ReelDetail", () => {
  it("shows the progress from the rows: voice, photos, music, video", () => {
    render(<ReelDetail reel={reel({ music_path: "music/x.flac" })} initialSlides={slides((i) => ({ voice_path: i < 4 ? `voice/${i}.mp3` : null, photo_path: i < 2 ? `photos/${i}.jpg` : null }))} />);
    const list = screen.getByRole("list", { name: "Progress" });
    expect(list.textContent).toContain("Voice 4/10");
    expect(list.textContent).toContain("Photos 2/10");
    expect(within(list).getByText("Music")).toBeTruthy();
    expect(within(list).getByText("Video")).toBeTruthy();
    expect(screen.getByText("Making… (voice)")).toBeTruthy();
  });

  it("a reel that needs attention shows the error and Try again calls the action", async () => {
    render(<ReelDetail reel={reel({ status: "attention", error: "ElevenLabs: out of credits. Top up, then press Try again." })} initialSlides={slides()} />);
    expect(screen.getByText(/ElevenLabs: out of credits/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Try again/ }));
    await waitFor(() => expect(A.retryReelAction).toHaveBeenCalledWith("reel-1"));
  });

  it("plays the signed video when the reel is ready (9:16, controls, inline)", () => {
    const { container } = render(<ReelDetail reel={reel({ status: "ready", video_path: "video/reel-1/v1.mp4" })} initialSlides={slides()} />);
    const video = container.querySelector("video")!;
    expect(video.getAttribute("src")).toBe("https://signed.example/video/reel-1/v1.mp4");
    expect(video.hasAttribute("controls")).toBe(true);
    expect(video.hasAttribute("playsinline")).toBe(true);
    expect(video.className).toMatch(/aspect-\[9\/16\]/);
    expect(video.className).toMatch(/max-h-\[70vh\]/);
  });

  it("has no video while the reel is still being made", () => {
    const { container } = render(<ReelDetail reel={reel({ video_path: null })} initialSlides={slides()} />);
    expect(container.querySelector("video")).toBeNull();
  });

  it("Say it as checks the spelling, then saves it for that slide (blank clears it)", async () => {
    render(<ReelDetail reel={reel({ status: "ready" })} initialSlides={slides((i) => (i === 1 ? { say_as: "Old" } : {}))} />);
    const input = screen.getAllByLabelText("Say it as")[0] as HTMLInputElement;
    expect(input.value).toBe("Old");
    const save = screen.getByRole("button", { name: "Save how to say Name1" }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    fireEvent.change(input, { target: { value: "Sear-sha 3" } });
    expect(screen.getByRole("alert").textContent).toMatch(/Use only letters/);
    expect(save.disabled).toBe(true);
    fireEvent.change(input, { target: { value: "Sear-sha" } });
    expect(screen.queryByRole("alert")).toBeNull();
    fireEvent.click(save);
    await waitFor(() => expect(A.setSayAsAction).toHaveBeenCalledWith("s1", "Sear-sha"));
    fireEvent.change(input, { target: { value: "" } });
    fireEvent.click(save);
    await waitFor(() => expect(A.setSayAsAction).toHaveBeenLastCalledWith("s1", null));
  });

  it("name slides have Swap name and Remake photo; the hook and closing slides only Remake photo", async () => {
    render(<ReelDetail reel={reel({ status: "ready" })} initialSlides={slides()} />);
    expect(screen.getAllByRole("button", { name: /^Swap name/ })).toHaveLength(8);
    expect(screen.getAllByRole("button", { name: /^Remake photo/ })).toHaveLength(10);
    expect(screen.getAllByLabelText("Say it as")).toHaveLength(8);
    fireEvent.click(screen.getByRole("button", { name: "Swap name Name3" }));
    await waitFor(() => expect(A.swapReelNameAction).toHaveBeenCalledWith("s3"));
    fireEvent.click(screen.getByRole("button", { name: "Remake photo of opening slide" }));
    await waitFor(() => expect(A.remakeReelPhotoAction).toHaveBeenCalledWith("s0"));
  });

  it("Delete asks first, then deletes and goes back to the list", async () => {
    render(<ReelDetail reel={reel({ status: "ready" })} initialSlides={slides()} />);
    fireEvent.click(screen.getByRole("button", { name: /Delete reel/ }));
    expect(screen.getByText("Delete this reel?")).toBeTruthy();
    expect(A.deleteReelAction).not.toHaveBeenCalled();
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Delete reel" }));
    await waitFor(() => expect(A.deleteReelAction).toHaveBeenCalledWith("reel-1"));
    await waitFor(() => expect(push).toHaveBeenCalledWith("/reels"));
  });

  it.each(["scheduled", "published", "publishing", "unsure"] as const)("on Facebook (%s): no Delete, slide changes are locked, the caption stays editable", (fb_state) => {
    render(<ReelDetail reel={reel({ status: "ready", fb_state, fb_scheduled_for: "2099-01-01T00:00:00Z" })} initialSlides={slides()} />);
    expect(screen.queryByRole("button", { name: /Delete reel/ })).toBeNull();
    expect(screen.getByText("This reel is on Facebook, scheduled, or may already be there, so its slides can't be changed.")).toBeTruthy();
    for (const b of [...screen.getAllByRole("button", { name: /^Swap name/ }), ...screen.getAllByRole("button", { name: /^Remake photo/ })]) expect((b as HTMLButtonElement).disabled).toBe(true);
    for (const i of screen.getAllByLabelText("Say it as")) expect((i as HTMLInputElement).disabled).toBe(true);
    expect((screen.getByRole("textbox", { name: "Caption" }) as HTMLTextAreaElement).readOnly).toBe(false);
  });

  it("a reel whose files were cleaned up says where the video is, and only the hook keeps its picture", () => {
    const { container } = render(<ReelDetail reel={reel({ status: "ready", fb_state: "published", video_path: null, music_path: null, files_removed_at: "2026-12-09T00:00:00Z" })}
      initialSlides={slides((i) => ({ photo_path: `photos/${i}.jpg`, voice_path: `voice/${i}.mp3` }))} />);
    expect(screen.getByText("The video was removed from storage 2 days after posting. Your PC copy is in OneDrive\\Pictures\\Unique Names\\Reels.")).toBeTruthy();
    expect(screen.queryByText("Loading the video…")).toBeNull();
    expect(container.querySelector("video")).toBeNull();
    expect([...container.querySelectorAll("img")].map((i) => i.getAttribute("src"))).toEqual(["https://signed.example/photos/0.jpg"]);
    expect(screen.getAllByTitle("Removed from storage after posting")).toHaveLength(9);
  });

  it("Swap name says it can take up to a minute while it runs, then asks for a caption rewrite", async () => {
    let done!: (v: { ok: true }) => void;
    A.swapReelNameAction.mockImplementationOnce(() => new Promise((res) => { done = res; }));
    render(<ReelDetail reel={reel({ status: "ready" })} initialSlides={slides()} />);
    expect(screen.queryByText(SWAP_WAIT)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Swap name Name2" }));
    expect(await screen.findByText("Picking a new name. This can take up to a minute.")).toBeTruthy();
    done({ ok: true });
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Name swapped. Press Rewrite caption so the caption matches."));
    expect(SWAPPED).toBe("Name swapped. Press Rewrite caption so the caption matches.");
    await waitFor(() => expect(screen.queryByText(SWAP_WAIT)).toBeNull());
  });

  it("saves an edited caption and rewrites it", async () => {
    render(<ReelDetail reel={reel({ status: "ready" })} initialSlides={slides()} />);
    const box = screen.getByRole("textbox", { name: "Caption" }) as HTMLTextAreaElement;
    fireEvent.change(box, { target: { value: "Mine. #b" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(A.saveReelCaptionAction).toHaveBeenCalledWith("reel-1", "Mine. #b"));
    fireEvent.click(screen.getByRole("button", { name: /Rewrite caption/ }));
    await waitFor(() => expect((screen.getByRole("textbox", { name: "Caption" }) as HTMLTextAreaElement).value).toBe("A new caption. #x"));
  });
});
