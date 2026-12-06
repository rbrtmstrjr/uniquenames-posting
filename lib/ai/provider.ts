import "server-only";
import { generateJson, type GenerateJsonInput, type GenerateJsonResult } from "./gemini";
import { claudeJson, CLAUDE_HAIKU, CLAUDE_SONNET, type ClaudeEffort } from "./claude";

/**
 * "small" = captions and name / theme / letter suggestions; "initials" = the fresh two-word names of a post by
 * initials (017) and their one rewrite: true meanings matter, so Claude Sonnet.
 */
export type AiTask = "small" | "initials";
export type AiJsonInput<T> = GenerateJsonInput<T> & { task: AiTask };

/** Which AI writes the text: Gemini unless AI_PROVIDER=claude (explicit only; no automatic fallback). */
export function aiProvider(): "gemini" | "claude" {
  return process.env.AI_PROVIDER?.trim().toLowerCase() === "claude" ? "claude" : "gemini";
}

/** The Claude model for a task: Sonnet for initials names, Haiku for everything else. */
export function claudeModelFor(task: AiTask): string {
  return task === "initials" ? CLAUDE_SONNET : CLAUDE_HAIKU;
}

/** Claude's effort on every task: these are all short answers. */
const CLAUDE_EFFORT: ClaudeEffort = "low";

/**
 * JSON from the configured AI. Gemini gets the call exactly as before; Claude gets the same prompt, schema,
 * budget and shape check with the task's model at low effort (Gemini's temperature, thinking and model id do
 * not apply to it). Never throws.
 */
export function aiJson<T>(input: AiJsonInput<T>): Promise<GenerateJsonResult<T>> {
  const { task, ...rest } = input;
  if (aiProvider() !== "claude") return generateJson<T>(rest);
  const { system, prompt, schema, timeoutMs, parse } = rest;
  return claudeJson<T>({ system, prompt, schema, timeoutMs, parse, model: claudeModelFor(task), effort: CLAUDE_EFFORT });
}
