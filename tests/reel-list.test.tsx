// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import type { NameReelRow } from "@/lib/db/types";
import type { ListSlide } from "@/lib/name-reels/progress";

vi.mock("next/link", () => ({ default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a> }));
vi.mock("@/lib/supabase/client", () => ({ createClient: () => ({}) }));
vi.mock("@/lib/realtime/use-table", () => ({ useRealtimeRows: (_t: string, initial: unknown[]) => [initial, vi.fn()] }));
let requested: { paths: (string | null | undefined)[]; bucket?: string } | null = null;
vi.mock("@/lib/realtime/signed-urls", () => ({
  useSignedUrls: (paths: (string | null | undefined)[], bucket?: string) => { requested = { paths, bucket }; return (p?: string | null) => (p ? `https://signed.example/${p}` : undefined); },
}));
const { ReelList } = await import("@/components/name-reels/reel-list");
const { reelChip, reelProgress } = await import("@/lib/name-reels/progress");

afterEach(cleanup);

const reel = (id: string, o: Partial<NameReelRow> = {}): NameReelRow => ({
  id, created_at: "2026-12-06T02:00:00Z", updated_at: "", gender: "boy", style: "two-word", letter: null, name_theme: null, title: `Title ${id}`, follow_line: "f",
  theme_id: null, subject_age: null, voice_id: "V", status: "ready", version: 1, claimed_at: null, attempts: 0, error: null, music_path: "m", music_seed: 1,
  video_path: "v", video_seconds: 30, pc_path: null, caption: null, caption_style: null, hashtag_set: null, fb_video_id: null, fb_permalink: null, fb_state: null,
  fb_scheduled_for: null, fb_attempt_at: null, fb_error: null, files_removed_at: null, ...o,
});
const slides = (id: string, voice: number, photos: number): ListSlide[] => Array.from({ length: 10 }, (_, i) => ({
  id: `${id}-${i}`, reel_id: id, position: i, photo_path: i < photos ? `photos/${id}/${i}.jpg` : null, voice_path: i < voice ? `voice/${id}/${i}.mp3` : null,
}));

describe("ReelList", () => {
  it("says so when there are no reels yet", () => {
    render(<ReelList reels={[]} slides={[]} />);
    expect(screen.getByText("No reels yet")).toBeTruthy();
    expect(screen.getByText("Make your first one.")).toBeTruthy();
    expect(screen.getByRole("link", { name: /New reel/ }).getAttribute("href")).toBe("/reels/new");
  });

  it("shows each reel's title, date, hook photo (from the name-reels bucket) and status", () => {
    const reels = [
      reel("a", { status: "making", music_path: null, video_path: null }),
      reel("b"),
      reel("c", { status: "attention" }),
      reel("d", { fb_state: "scheduled", fb_scheduled_for: "2099-01-01T11:00:00Z" }),
      reel("e", { fb_state: "published" }),
    ];
    const { container } = render(<ReelList reels={reels} slides={[...slides("a", 10, 3), ...slides("b", 10, 10)]} />);
    expect(screen.getByText("Title a")).toBeTruthy();
    expect(screen.getAllByText(/Dec 6/).length).toBe(5);
    expect(screen.getByText("Making… (photos)")).toBeTruthy();
    expect(screen.getByText("Ready")).toBeTruthy();
    expect(screen.getByText("Needs attention")).toBeTruthy();
    expect(screen.getByText(/^Scheduled for .*Jan 1/)).toBeTruthy();
    expect(screen.getByText("Posted")).toBeTruthy();
    expect(container.querySelector('a[href="/reels/a"] img')!.getAttribute("src")).toBe("https://signed.example/photos/a/0.jpg");
    expect(requested!.bucket).toBe("name-reels");
  });
});

describe("reel progress", () => {
  const r = { music_path: null, video_path: null };
  it("names the first step that is not done, in the worker's order", () => {
    expect(reelProgress(r, slides("x", 4, 0)).step).toBe("voice");
    expect(reelProgress(r, slides("x", 10, 9)).step).toBe("photos");
    expect(reelProgress(r, slides("x", 10, 10)).step).toBe("music");
    expect(reelProgress({ music_path: "m", video_path: null }, slides("x", 10, 10)).step).toBe("video");
    expect(reelProgress({ music_path: "m", video_path: "v" }, slides("x", 10, 10)).step).toBeNull();
  });
  it("a scheduled time that has passed counts as posted", () => {
    const p = reelProgress({ music_path: "m", video_path: "v" }, slides("x", 10, 10));
    const base = { status: "ready" as const, fb_state: "scheduled" as const, fb_scheduled_for: "2026-12-06T00:00:00Z" };
    expect(reelChip(base, p, Date.parse("2026-12-05T00:00:00Z"))).toEqual({ kind: "scheduled", at: "2026-12-06T00:00:00Z" });
    expect(reelChip(base, p, Date.parse("2026-12-07T00:00:00Z"))).toEqual({ kind: "posted" });
  });
});
