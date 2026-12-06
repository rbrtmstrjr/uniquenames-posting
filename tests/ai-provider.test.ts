import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { generateJson, claudeJson } = vi.hoisted(() => ({ generateJson: vi.fn(), claudeJson: vi.fn() }));
vi.mock("@/lib/ai/gemini", () => ({ generateJson }));
vi.mock("@/lib/ai/claude", () => ({ claudeJson, CLAUDE_HAIKU: "claude-haiku-5-5", CLAUDE_SONNET: "claude-sonnet-5-5", CLAUDE_OPUS: "claude-opus-5-5" }));

import { aiJson, aiProvider, claudeModelFor } from "@/lib/ai/provider";
import type { GeminiSchema } from "@/lib/ai/gemini";

const schema: GeminiSchema = { type: "OBJECT", properties: { a: { type: "STRING" } }, required: ["a"] };
const parse = (x: unknown) => x as { a: string };
const input = {
  system: "s", prompt: "p", schema, timeoutMs: 9000, parse, temperature: 1, model: "gemini-3.1-pro-preview", thinkingLevel: "low" as const,
};

beforeEach(() => {
  generateJson.mockReset().mockResolvedValue({ ok: true, data: { a: "g" } });
  claudeJson.mockReset().mockResolvedValue({ ok: true, data: { a: "c" } });
  vi.stubEnv("AI_PROVIDER", "");
});
afterEach(() => vi.unstubAllEnvs());

describe("aiProvider", () => {
  it("is Gemini unless AI_PROVIDER=claude", () => {
    expect(aiProvider()).toBe("gemini");
    vi.stubEnv("AI_PROVIDER", "openai");
    expect(aiProvider()).toBe("gemini");
    vi.stubEnv("AI_PROVIDER", " Claude ");
    expect(aiProvider()).toBe("claude");
  });
});

describe("claudeModelFor", () => {
  it("uses Haiku for small tasks and Sonnet for initials names", () => {
    expect(claudeModelFor("small")).toBe("claude-haiku-5-5");
    expect(claudeModelFor("initials")).toBe("claude-sonnet-5-5");
  });
});

describe("aiJson", () => {
  it("passes the call to Gemini unchanged by default (task removed)", async () => {
    const r = await aiJson({ ...input, task: "small" });
    expect(r).toEqual({ ok: true, data: { a: "g" } });
    expect(generateJson).toHaveBeenCalledWith(input);
    expect(claudeJson).not.toHaveBeenCalled();
  });

  it("sends small tasks to Haiku at low effort without the Gemini-only settings", async () => {
    vi.stubEnv("AI_PROVIDER", "claude");
    const r = await aiJson({ system: "s", prompt: "p", schema, timeoutMs: 5000, task: "small", temperature: 0.4, thinkingBudget: 2048 });
    expect(r).toEqual({ ok: true, data: { a: "c" } });
    expect(generateJson).not.toHaveBeenCalled();
    expect(claudeJson).toHaveBeenCalledWith({ system: "s", prompt: "p", schema, timeoutMs: 5000, parse: undefined, model: "claude-haiku-5-5", effort: "low" });
  });
});

describe("aiJson: initials names", () => {
  it("go to Claude Sonnet at low effort with AI_PROVIDER=claude, and to Gemini unchanged otherwise", async () => {
    await aiJson({ ...input, task: "initials" });
    expect(generateJson).toHaveBeenCalledWith(input);
    vi.stubEnv("AI_PROVIDER", "claude");
    await aiJson({ ...input, task: "initials" });
    expect(claudeJson).toHaveBeenCalledWith({ system: "s", prompt: "p", schema, timeoutMs: 9000, parse, model: "claude-sonnet-5-5", effort: "low" });
  });
});
