// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { RESIGN_INTERVAL_MS, RESIGN_RETRY_MS, RESIGN_WINDOW_MS, nextResignDelay, pathsNeedingSignature, signedUrlsNow, useSignedUrls } from "@/lib/realtime/signed-urls";

const { buckets, createSignedUrls } = vi.hoisted(() => {
  const buckets: string[] = [];
  const createSignedUrls = vi.fn(async (paths: string[]) => ({ data: paths.map((path) => ({ path, signedUrl: `https://x/${buckets.at(-1)}/${path}` })) }));
  return { buckets, createSignedUrls };
});
vi.mock("@/lib/supabase/client", () => ({ createClient: () => ({ storage: { from: (b: string) => { buckets.push(b); return { createSignedUrls }; } } }) }));
afterEach(() => { cleanup(); buckets.length = 0; createSignedUrls.mockClear(); });

function Probe({ path, bucket }: { path: string; bucket?: string }) {
  const urlFor = useSignedUrls([path], bucket);
  return createElement("span", { "data-testid": `u-${bucket ?? "default"}` }, urlFor(path) ?? "none");
}

describe("signed URL refresh", () => {
  const now = 1_000_000_000;
  const HOUR = 3_600_000;
  it("re-signs missing paths and ones expiring within ~5 minutes", () => {
    const cache = new Map([
      ["fresh", { exp: now + 30 * 60_000 }],
      ["soon", { exp: now + 4 * 60_000 }],
      ["expired", { exp: now - 1 }],
    ]);
    expect(pathsNeedingSignature(["fresh", "soon", "expired", "new"], cache, now)).toEqual(["soon", "expired", "new"]);
    expect(RESIGN_WINDOW_MS).toBe(5 * 60_000);
  });
  it("runs the refresh timer every ~50 min for freshly signed URLs", () => {
    expect(RESIGN_INTERVAL_MS).toBe(50 * 60_000);
    expect(nextResignDelay(["p"], new Map([["p", { exp: now + HOUR }]]), now)).toBe(RESIGN_INTERVAL_MS);
  });
  it("fires earlier when a cached URL enters the re-sign window sooner, and that tick re-signs it", () => {
    const cache = new Map([["a", { exp: now + HOUR }], ["b", { exp: now + 20 * 60_000 }]]);
    const delay = nextResignDelay(["a", "b"], cache, now);
    expect(delay).toBe(15 * 60_000);
    expect(pathsNeedingSignature(["a", "b"], cache, now + delay)).toEqual(["b"]);
  });
  it("retries soon (not in a tight loop) when something is missing or already due", () => {
    expect(nextResignDelay(["x"], new Map(), now)).toBe(RESIGN_RETRY_MS);
    expect(nextResignDelay(["p"], new Map([["p", { exp: now - 1 }]]), now)).toBe(RESIGN_RETRY_MS);
  });
});

describe("signed URL buckets", () => {
  it("signs from the cards bucket unless another is asked for, and keeps each bucket's URLs apart", async () => {
    render(createElement("div", null, createElement(Probe, { path: "same.jpg" }), createElement(Probe, { path: "same.jpg", bucket: "name-reels" })));
    await waitFor(() => expect(screen.getByTestId("u-default").textContent).toBe("https://x/cards/same.jpg"));
    await waitFor(() => expect(screen.getByTestId("u-name-reels").textContent).toBe("https://x/name-reels/same.jpg"));
    expect(new Set(buckets)).toEqual(new Set(["cards", "name-reels"]));
  });
  it("signedUrlsNow defaults to cards and takes a bucket", async () => {
    await signedUrlsNow(["a.jpg"]);
    await signedUrlsNow(["b.mp4"], "name-reels");
    expect(buckets).toEqual(["cards", "name-reels"]);
  });
});
