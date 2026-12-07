import { describe, expect, it } from "vitest";
import { FacebookError, GRAPH_VERSION, appSecretProof, graphClient } from "@/lib/facebook/graph";

const cfg = { pageId: "111", token: "PAGE-TOKEN", appSecret: "SECRET" };

interface Call { method: string; url: URL; params: URLSearchParams; headers: Record<string, string> }
/** A fake Facebook: records every request and answers with `answer(call)`. */
function fakeFetch(answer: (c: Call) => { status?: number; body: unknown } | "throw") {
  const calls: Call[] = [];
  const fetchImpl = (async (input: string | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    const method = init?.method ?? "GET";
    const params = method === "GET" || method === "DELETE" ? url.searchParams : new URLSearchParams(String(init?.body ?? ""));
    const call = { method, url, params, headers: (init?.headers ?? {}) as Record<string, string> };
    calls.push(call);
    const a = answer(call);
    if (a === "throw") throw new TypeError("fetch failed");
    return new Response(JSON.stringify(a.body), { status: a.status ?? 200, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  return { fetchImpl, calls };
}

describe("Facebook Reels (graph client)", () => {
  it("starts a reel: POST /{page}/video_reels upload_phase=start, signed", async () => {
    const { fetchImpl, calls } = fakeFetch(() => ({ body: { video_id: "V1", upload_url: "https://rupload.facebook.com/video-upload/v26.0/V1" } }));
    expect(await graphClient(cfg, fetchImpl).startReel()).toEqual({ videoId: "V1", uploadUrl: "https://rupload.facebook.com/video-upload/v26.0/V1" });
    expect(calls[0].method).toBe("POST");
    expect(calls[0].url.pathname).toBe(`/${GRAPH_VERSION}/111/video_reels`);
    expect(calls[0].params.get("upload_phase")).toBe("start");
    expect(calls[0].params.get("access_token")).toBe("PAGE-TOKEN");
    expect(calls[0].params.get("appsecret_proof")).toBe(appSecretProof("PAGE-TOKEN", "SECRET"));
  });

  it("uploads from a URL: rupload.facebook.com with Authorization: OAuth and the file_url header", async () => {
    const { fetchImpl, calls } = fakeFetch(() => ({ body: { success: true } }));
    await graphClient(cfg, fetchImpl).uploadReelFromUrl("V1", "https://signed.example/v.mp4?token=x");
    expect(calls[0].method).toBe("POST");
    expect(calls[0].url.origin + calls[0].url.pathname).toBe("https://rupload.facebook.com/video-upload/v26.0/V1");
    expect(calls[0].headers.Authorization).toBe("OAuth PAGE-TOKEN");
    expect(calls[0].headers.file_url).toBe("https://signed.example/v.mp4?token=x");
  });

  it("upload: a refusal is a FacebookError, a missing success is not accepted, no answer is network", async () => {
    const refused = fakeFetch(() => ({ status: 400, body: { error: { message: "Video file is invalid", code: 100 } } }));
    await expect(graphClient(cfg, refused.fetchImpl).uploadReelFromUrl("V1", "u")).rejects.toMatchObject({ kind: "other", code: 100, message: "Video file is invalid" });
    const noSuccess = fakeFetch(() => ({ body: {} }));
    await expect(graphClient(cfg, noSuccess.fetchImpl).uploadReelFromUrl("V1", "u")).rejects.toBeInstanceOf(FacebookError);
    const down = fakeFetch(() => "throw");
    await expect(graphClient(cfg, down.fetchImpl).uploadReelFromUrl("V1", "u")).rejects.toMatchObject({ kind: "network" });
  });

  it("finishes published: video_state=PUBLISHED with the caption as description", async () => {
    const { fetchImpl, calls } = fakeFetch(() => ({ body: { success: true } }));
    await graphClient(cfg, fetchImpl).finishReel({ videoId: "V1", description: "Names #a" });
    expect(calls[0].url.pathname).toBe(`/${GRAPH_VERSION}/111/video_reels`);
    expect(Object.fromEntries(calls[0].params)).toMatchObject({ upload_phase: "finish", video_id: "V1", description: "Names #a", video_state: "PUBLISHED" });
    expect(calls[0].params.has("scheduled_publish_time")).toBe(false);
  });

  it("finishes scheduled: video_state=SCHEDULED and scheduled_publish_time in unix seconds", async () => {
    const { fetchImpl, calls } = fakeFetch(() => ({ body: { success: true } }));
    await graphClient(cfg, fetchImpl).finishReel({ videoId: "V1", description: "d", scheduledAt: new Date("2026-12-10T11:00:00Z") });
    expect(calls[0].params.get("video_state")).toBe("SCHEDULED");
    expect(calls[0].params.get("scheduled_publish_time")).toBe(String(Date.parse("2026-12-10T11:00:00Z") / 1000));
  });

  it("deletes a video (cancels a scheduled reel): DELETE /{videoId}", async () => {
    const { fetchImpl, calls } = fakeFetch(() => ({ body: { success: true } }));
    await graphClient(cfg, fetchImpl).deleteVideo("V1");
    expect(calls[0].method).toBe("DELETE");
    expect(calls[0].url.pathname).toBe(`/${GRAPH_VERSION}/V1`);
    expect(calls[0].params.get("appsecret_proof")).toBe(appSecretProof("PAGE-TOKEN", "SECRET"));
  });

  it("maps an error JSON to FacebookError (kind, code, subcode)", async () => {
    const { fetchImpl } = fakeFetch(() => ({ status: 400, body: { error: { message: "Token expired", code: 190, error_subcode: 463 } } }));
    const fb = graphClient(cfg, fetchImpl);
    for (const run of [() => fb.startReel(), () => fb.finishReel({ videoId: "V1", description: "" }), () => fb.deleteVideo("V1")]) {
      await expect(run()).rejects.toMatchObject({ name: "FacebookError", kind: "auth", code: 190, subcode: 463 });
    }
  });
});
