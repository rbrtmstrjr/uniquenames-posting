// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import type { NameReelRow } from "@/lib/db/types";

const { toast, publishReelAction, cancelReelScheduleAction } = vi.hoisted(() => ({
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() },
  publishReelAction: vi.fn(),
  cancelReelScheduleAction: vi.fn(),
}));
vi.mock("sonner", () => ({ toast }));
vi.mock("@/lib/actions/name-reels", () => ({ publishReelAction, cancelReelScheduleAction }));
const { ReelFacebookPanel } = await import("@/components/name-reels/reel-facebook-panel");

const reel = (o: Partial<NameReelRow> = {}) => ({ id: "r1", status: "ready", video_path: "video/r1/v1.mp4", fb_state: null, ...o }) as NameReelRow;
const btn = (name: RegExp) => screen.getByRole("button", { name }) as HTMLButtonElement;
const hasBtn = (name: RegExp) => screen.queryByRole("button", { name }) !== null;

afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe("ReelFacebookPanel", () => {
  it("shows Post now and Schedule for a ready reel; Post now asks first, then sends the box's caption", async () => {
    publishReelAction.mockResolvedValueOnce({ ok: true, state: "published", permalink: "https://www.facebook.com/reel/V", scheduledFor: null });
    const onPatch = vi.fn();
    render(<ReelFacebookPanel reel={reel()} caption="Box text" connected onPatch={onPatch} />);
    expect(hasBtn(/Schedule/)).toBe(true);
    fireEvent.click(btn(/^Post now$/));
    expect(publishReelAction).not.toHaveBeenCalled();
    await act(async () => { fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: /Post now/ })); });
    expect(publishReelAction).toHaveBeenCalledWith("r1", { caption: "Box text", retryUnsure: false });
    expect(onPatch).toHaveBeenLastCalledWith(expect.objectContaining({ fb_state: "published", fb_permalink: "https://www.facebook.com/reel/V" }));
    expect(toast.success).toHaveBeenCalledWith("Posted to Facebook");
  });

  it("is disabled with the reason until Facebook is connected and the video is made", () => {
    render(<ReelFacebookPanel reel={reel()} caption="c" connected={false} onPatch={vi.fn()} />);
    expect(btn(/^Post now$/).disabled).toBe(true);
    expect(btn(/Schedule/).disabled).toBe(true);
    expect(screen.getByText(/Connect Facebook first/)).toBeTruthy();
    cleanup();
    render(<ReelFacebookPanel reel={reel({ status: "making", video_path: null })} caption="c" connected onPatch={vi.fn()} />);
    expect(btn(/^Post now$/).disabled).toBe(true);
    expect(screen.getByText(/video is not ready yet/)).toBeTruthy();
  });

  it("the schedule picker has Manila min and max (15 minutes to 29 days) and a default, and schedules at the picked time", async () => {
    const at = new Date(Date.now() + 2 * 24 * 3600_000);
    const value = new Date(at.getTime() + 8 * 3600_000).toISOString().slice(0, 16);
    publishReelAction.mockResolvedValueOnce({ ok: true, state: "scheduled", permalink: null, scheduledFor: `${value}:00+08:00` });
    render(<ReelFacebookPanel reel={reel()} caption="c" connected onPatch={vi.fn()} />);
    fireEvent.click(btn(/Schedule/));
    const input = screen.getByLabelText("Date and time") as HTMLInputElement;
    expect(input.type).toBe("datetime-local");
    expect(input.value).toMatch(/^\d{4}-\d{2}-\d{2}T19:00$/);
    const minMs = Date.parse(`${input.min}:00+08:00`) - Date.now(), maxMs = Date.parse(`${input.max}:00+08:00`) - Date.now();
    expect(minMs).toBeGreaterThan(14 * 60_000);
    expect(minMs).toBeLessThan(17 * 60_000);
    expect(maxMs).toBeGreaterThan(29 * 24 * 3600_000 - 120_000);
    expect(maxMs).toBeLessThan(29 * 24 * 3600_000 + 120_000);
    fireEvent.change(input, { target: { value: "2020-01-01T10:00" } });
    expect(screen.getByText(/at least 15 minutes from now/)).toBeTruthy();
    expect((within(screen.getByRole("dialog")).getByRole("button", { name: /Schedule/ }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(input, { target: { value } });
    await act(async () => { fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: /Schedule/ })); });
    expect(publishReelAction).toHaveBeenCalledWith("r1", { caption: "c", scheduledAt: new Date(`${value}:00+08:00`).toISOString() });
  });

  it("a scheduled reel shows Cancel schedule (no Post now), and cancelling puts it back to ready", async () => {
    cancelReelScheduleAction.mockResolvedValueOnce({ ok: true });
    const onPatch = vi.fn();
    render(<ReelFacebookPanel reel={reel({ fb_state: "scheduled", fb_scheduled_for: new Date(Date.now() + 3600_000).toISOString() })} caption="c" connected onPatch={onPatch} />);
    expect(screen.getByText(/Scheduled for/)).toBeTruthy();
    expect(hasBtn(/^Post now$/)).toBe(false);
    fireEvent.click(btn(/Cancel schedule/));
    await act(async () => { fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: /Cancel schedule/ })); });
    expect(cancelReelScheduleAction).toHaveBeenCalledWith("r1");
    expect(onPatch).toHaveBeenCalledWith(expect.objectContaining({ fb_state: null, fb_video_id: null, fb_scheduled_for: null }));
  });

  it("cancelling a reel whose video is gone shows the server's message instead of back to ready", async () => {
    cancelReelScheduleAction.mockResolvedValueOnce({ ok: true, videoGone: true, message: "Cancelled on Facebook. The video was cleaned up." });
    render(<ReelFacebookPanel reel={reel({ fb_state: "scheduled", fb_scheduled_for: new Date(Date.now() + 3600_000).toISOString() })} caption="c" connected onPatch={vi.fn()} />);
    fireEvent.click(btn(/Cancel schedule/));
    await act(async () => { fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: /Cancel schedule/ })); });
    expect(toast.success).toHaveBeenCalledWith("Cancelled on Facebook. The video was cleaned up.", expect.anything());
  });

  it("a posted reel links to it; an unsure one offers only a deliberate Retry anyway", () => {
    render(<ReelFacebookPanel reel={reel({ fb_state: "published", fb_permalink: "https://www.facebook.com/reel/V" })} caption="c" connected onPatch={vi.fn()} />);
    expect(screen.getByText("Posted to Facebook")).toBeTruthy();
    expect((screen.getByRole("link", { name: /View reel/ }) as HTMLAnchorElement).href).toBe("https://www.facebook.com/reel/V");
    expect(hasBtn(/Post now/)).toBe(false);
    cleanup();
    render(<ReelFacebookPanel reel={reel({ fb_state: "unsure" })} caption="c" connected onPatch={vi.fn()} />);
    expect(screen.getByRole("alert").textContent).toMatch(/may or may not be on your Page/);
    expect(hasBtn(/^Schedule$/)).toBe(false);
    fireEvent.click(btn(/Retry anyway/));
    expect(screen.getByRole("dialog").textContent).toMatch(/Only do this if you checked your Page/);
  });

  it("a failed reel shows the reason and can be posted again", () => {
    render(<ReelFacebookPanel reel={reel({ fb_state: "failed", fb_error: "Facebook refused: Video too long Nothing was posted." })} caption="c" connected onPatch={vi.fn()} />);
    expect(screen.getByText(/Video too long/)).toBeTruthy();
    expect(btn(/^Post now$/).disabled).toBe(false);
  });

  it("when the answer is lost, it says the reel may still finish", async () => {
    publishReelAction.mockRejectedValueOnce(new Error("network"));
    render(<ReelFacebookPanel reel={reel()} caption="c" connected onPatch={vi.fn()} />);
    fireEvent.click(btn(/^Post now$/));
    await act(async () => { fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: /Post now/ })); });
    expect(toast.warning).toHaveBeenCalledWith(expect.stringMatching(/It may still finish/), expect.anything());
  });
});
