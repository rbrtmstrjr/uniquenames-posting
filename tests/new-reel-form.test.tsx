// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ThemeRow } from "@/lib/db/types";
import { polyfillRadix } from "./helpers/radix-jsdom";

const push = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));
vi.mock("next/link", () => ({ default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a> }));
let health = "ready";
vi.mock("@/components/shell/app-shell", () => ({ useWorkerContext: () => ({ health, lastSeen: "now", row: null }) }));
const { createReelAction } = vi.hoisted(() => ({ createReelAction: vi.fn(async (_i: unknown) => ({ ok: true as const, reelId: "reel-1" })) }));
vi.mock("@/lib/actions/name-reels", () => ({ createReelAction }));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));
const { NewReelForm } = await import("@/components/name-reels/new-reel-form");

beforeAll(polyfillRadix);
afterEach(() => { cleanup(); health = "ready"; createReelAction.mockClear(); push.mockClear(); });

const theme = (id: string, title: string, gender: "boy" | "girl" = "boy"): ThemeRow => ({
  id, title, gender, backdrop: "b", outfit: "o", props: "p", lighting: "l", palette: "c",
  status: "available", sort_order: 0, used_on: null, preview_card_id: null, created_at: "", updated_at: "",
});
const themes = [theme("t1", "Autumn Harvest"), theme("t2", "Ocean Blue"), theme("g1", "Pink Bloom", "girl")];
const NAME_THEMES = "Biblical\nSoft and cool (gentle)";
const generate = () => screen.getByRole("button", { name: /Generate/ }) as HTMLButtonElement;
const sent = () => createReelAction.mock.calls.at(-1)![0] as Record<string, unknown>;

describe("NewReelForm", () => {
  it("defaults to Single and sends the next theme and a random child age", async () => {
    render(<NewReelForm themes={themes} hasVoice />);
    expect(screen.getByRole("radio", { name: "Single" }).getAttribute("aria-checked")).toBe("true");
    expect(screen.getByRole("combobox", { name: "Photoshoot theme" }).textContent).toContain("Autumn Harvest (next)");
    fireEvent.click(generate());
    await waitFor(() => expect(createReelAction).toHaveBeenCalledTimes(1));
    expect(sent()).toMatchObject({ gender: "boy", style: "single", themeId: "t1", subjectAge: "random" });
    expect(sent()).not.toHaveProperty("letter");
    expect(sent()).not.toHaveProperty("nameTheme");
    expect(String(sent().requestId)).toMatch(/^[0-9a-f-]{36}$/);
    await waitFor(() => expect(push).toHaveBeenCalledWith("/reels/reel-1"));
  });

  it("is locked with the reason as visible text when the PC is offline", () => {
    health = "offline";
    render(<NewReelForm themes={themes} hasVoice />);
    expect(generate().disabled).toBe(true);
    expect(screen.getByText("Your PC is offline — turn it on to generate")).toBeTruthy();
  });

  it("is locked with the Settings note when no voice is saved", () => {
    render(<NewReelForm themes={themes} hasVoice={false} />);
    expect(generate().disabled).toBe(true);
    expect(screen.getByText(/Pick a voice in Settings > Reels first\./)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Open Settings" }).getAttribute("href")).toBe("/settings");
  });

  it("the topic switch sends a letter, or a name theme, or neither", async () => {
    render(<NewReelForm themes={themes} nameThemes={NAME_THEMES} hasVoice />);
    fireEvent.click(screen.getByRole("radio", { name: "Letter A–Z" }));
    expect(screen.getByRole("combobox", { name: "Letter" }).textContent).toContain("A");
    fireEvent.click(generate());
    await waitFor(() => expect(createReelAction).toHaveBeenCalledTimes(1));
    expect(sent()).toMatchObject({ letter: "A" });
    expect(sent()).not.toHaveProperty("nameTheme");
    await waitFor(() => expect(push).toHaveBeenCalled());
    cleanup();

    render(<NewReelForm themes={themes} nameThemes={NAME_THEMES} hasVoice />);
    fireEvent.click(screen.getByRole("radio", { name: "Name theme" }));
    fireEvent.click(generate());
    await waitFor(() => expect(createReelAction).toHaveBeenCalledTimes(2));
    expect(sent()).toMatchObject({ nameTheme: "Biblical" });
    expect(sent()).not.toHaveProperty("letter");
  });

  it("says how many names Settings > Reels gives (a count, or Random)", () => {
    render(<NewReelForm themes={themes} hasVoice nameCount={22} />);
    expect(screen.getByText(/^22 names, each one read aloud/)).toBeTruthy();
    cleanup();
    render(<NewReelForm themes={themes} hasVoice nameCount={null} />);
    expect(screen.getByText(/^15 to 30 names \(Random\), each one read aloud/)).toBeTruthy();
  });

  it("shows the waiting text while it runs, and a failed press can be repeated with the same request id", async () => {
    let finish: (r: { ok: false; error: string }) => void = () => {};
    createReelAction.mockImplementationOnce(() => new Promise((res) => { finish = res as typeof finish; }) as never);
    render(<NewReelForm themes={themes} hasVoice />);
    fireEvent.click(generate());
    expect(await screen.findByText("Picking 15 to 30 names… this can take up to 3 minutes.")).toBeTruthy();
    expect(generate().disabled).toBe(true);
    finish({ ok: false, error: "Nope" });
    await waitFor(() => expect(generate().disabled).toBe(false));
    fireEvent.click(generate());
    await waitFor(() => expect(createReelAction).toHaveBeenCalledTimes(2));
    expect(createReelAction.mock.calls[1][0]).toMatchObject({ requestId: (createReelAction.mock.calls[0][0] as { requestId: string }).requestId });
  });
});
