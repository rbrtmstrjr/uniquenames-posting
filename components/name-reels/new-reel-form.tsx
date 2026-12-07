"use client";
import Link from "next/link";
import { useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Loader2, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Panel } from "@/components/ui/panel";
import { Segmented } from "@/components/ui/segmented";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/shadcn/select";
import { GenerateLockNote } from "@/components/shell/generate-lock-note";
import { useWorkerContext } from "@/components/shell/app-shell";
import { canGenerate } from "@/lib/status/worker-health";
import { callAction } from "@/lib/actions/call";
import { createReelAction } from "@/lib/actions/name-reels";
import type { CreateReelInput } from "@/lib/name-reels/create";
import { NO_VOICE, REEL_NAMES_MAX, REEL_NAMES_MIN } from "@/lib/name-reels/plan";
import { parseNameThemes } from "@/lib/autopilot/name-themes";
import { AGE_CHOICES, AGE_LABELS, type AgeChoice } from "@/lib/planner/age";
import type { Gender, NameStyle, ThemeRow } from "@/lib/db/types";

const LETTERS = Array.from({ length: 26 }, (_, i) => String.fromCharCode(65 + i));
type Topic = "letter" | "theme" | "none";

function Field({ label, id, children }: { label: string; id?: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <span id={id} className="mb-2 block text-sm font-semibold text-ink">{label}</span>
      {children}
    </div>
  );
}

/** The New reel form: who the names are for, what they have in common, the photoshoot and the child's age. */
export function NewReelForm({ themes, nameThemes, hasVoice, nameCount = null }: {
  /** The unused photoshoot themes, the next one first. */
  themes: ThemeRow[];
  /** settings.autopilot_name_themes (one per line), or undefined before it exists. */
  nameThemes?: string;
  /** An ElevenLabs voice is saved in Settings > Reels. */
  hasVoice: boolean;
  /** Names per reel from Settings > Reels; null = Random (15 to 30). */
  nameCount?: number | null;
}) {
  const router = useRouter();
  const { health } = useWorkerContext();
  const gen = canGenerate(health);
  const [gender, setGender] = useState<Gender>("boy");
  const [style, setStyle] = useState<NameStyle>("single");
  const nameThemeList = useMemo(() => parseNameThemes(nameThemes), [nameThemes]);
  const [topic, setTopic] = useState<Topic>("none");
  const [letter, setLetter] = useState("A");
  const [nameTheme, setNameTheme] = useState(() => nameThemeList[0]?.title ?? "");
  const [themeId, setThemeId] = useState("");
  const [age, setAge] = useState<AgeChoice>("random");
  const [busy, setBusy] = useState(false);
  // One id per submission: pressing again with the same choices reuses it, so the server makes no second reel.
  const request = useRef<{ key: string; id: string } | null>(null);

  const genderThemes = useMemo(() => themes.filter((t) => t.gender === gender), [themes, gender]);
  const theme = genderThemes.find((t) => t.id === themeId) ?? genderThemes[0];
  const topics: { value: Topic; label: string }[] = [
    { value: "letter", label: "Letter A–Z" },
    ...(nameThemeList.length ? [{ value: "theme" as const, label: "Name theme" }] : []),
    { value: "none", label: "None" },
  ];
  const howMany = nameCount ?? `${REEL_NAMES_MIN} to ${REEL_NAMES_MAX}`;
  const blocked = !gen.ok ? null : !hasVoice ? NO_VOICE : !theme ? `No ${gender} theme left. Add a theme first.` : null;

  const generate = async () => {
    if (busy || !gen.ok || blocked) return;
    const input: Omit<CreateReelInput, "requestId"> = {
      gender, style, themeId: theme?.id, subjectAge: age,
      ...(topic === "letter" ? { letter } : topic === "theme" ? { nameTheme } : {}),
    };
    const key = JSON.stringify(input);
    if (request.current?.key !== key) request.current = { key, id: crypto.randomUUID() };
    setBusy(true);
    const r = await callAction(() => createReelAction({ ...input, requestId: request.current!.id }));
    if (!r.ok) { setBusy(false); toast.error(r.error); return; }
    router.push(`/reels/${r.reelId}`);
  };

  return (
    <Panel>
      <div className="space-y-6">
        <div className="grid grid-cols-2 gap-4">
          <Field label="Gender">
            <Segmented fill label="Gender" value={gender} onChange={(v) => { setGender(v); setThemeId(""); }}
              options={[{ value: "boy", label: "Boy" }, { value: "girl", label: "Girl" }]} />
          </Field>
          <Field label="Name style">
            <Segmented fill label="Name style" value={style} onChange={setStyle}
              options={[{ value: "single", label: "Single" }, { value: "two-word", label: "Two-word" }]} />
          </Field>
        </div>

        <Field label="Names">
          <div className="space-y-3">
            <Segmented fill label="Names" value={topic} onChange={setTopic} options={topics} />
            {topic === "letter" && (
              <Select value={letter} onValueChange={setLetter}>
                <SelectTrigger aria-label="Letter" className="w-full font-semibold"><SelectValue /></SelectTrigger>
                <SelectContent position="popper" collisionPadding={{ top: 8, bottom: 80 }} className="max-h-[min(20rem,var(--radix-select-content-available-height))]">
                  {LETTERS.map((l) => <SelectItem key={l} value={l}>Names starting with {l}</SelectItem>)}
                </SelectContent>
              </Select>
            )}
            {topic === "theme" && (
              <Select value={nameTheme} onValueChange={setNameTheme}>
                <SelectTrigger aria-label="Name theme" className="w-full font-semibold"><SelectValue /></SelectTrigger>
                <SelectContent position="popper" collisionPadding={{ top: 8, bottom: 80 }} className="max-h-[min(20rem,var(--radix-select-content-available-height))]">
                  {nameThemeList.map((t) => <SelectItem key={t.title} value={t.title}>{t.title}</SelectItem>)}
                </SelectContent>
              </Select>
            )}
          </div>
        </Field>

        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Photoshoot theme" id="reel-theme-label">
            <Select value={theme?.id ?? ""} onValueChange={setThemeId} disabled={!genderThemes.length}>
              <SelectTrigger aria-labelledby="reel-theme-label" className="w-full font-semibold"><SelectValue placeholder={`No ${gender} theme left`} /></SelectTrigger>
              <SelectContent position="popper" collisionPadding={{ top: 8, bottom: 80 }} className="max-h-[min(20rem,var(--radix-select-content-available-height))]">
                {genderThemes.map((t, i) => <SelectItem key={t.id} value={t.id}>{i === 0 ? `${t.title} (next)` : t.title}</SelectItem>)}
              </SelectContent>
            </Select>
          </Field>
          <Field label="Child age" id="reel-age-label">
            <Select value={age} onValueChange={(v) => setAge(v as AgeChoice)}>
              <SelectTrigger aria-labelledby="reel-age-label" className="w-full font-semibold">
                <SelectValue>{age === "random" ? "Random · 0–7" : AGE_LABELS[age]}</SelectValue>
              </SelectTrigger>
              <SelectContent position="popper" collisionPadding={{ top: 8, bottom: 80 }} className="max-h-[min(20rem,var(--radix-select-content-available-height))]">
                {AGE_CHOICES.map((a) => <SelectItem key={a} value={a}>{AGE_LABELS[a]}</SelectItem>)}
              </SelectContent>
            </Select>
          </Field>
        </div>

        <div className="flex flex-col gap-3 border-t border-line pt-5 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0 space-y-1">
            {!gen.ok ? <GenerateLockNote reason={gen.reason} className="w-fit" />
              : busy ? <p role="status" className="flex items-center gap-1.5 text-sm font-semibold text-ink"><Loader2 className="size-4 animate-spin" aria-hidden /> Picking {howMany} names… this can take up to 3 minutes.</p>
                : blocked ? (
                  <p className="text-xs font-semibold text-warn-text">
                    {blocked} {!hasVoice && <Link href="/settings" className="underline">Open Settings</Link>}
                  </p>
                ) : <p className="text-xs text-muted">{nameCount === null ? `${howMany} names (Random)` : `${howMany} names`}, each one read aloud with its meaning on screen (change it in <Link href="/settings" className="underline">Settings &gt; Reels</Link>). Your PC makes the voice, photos, music and video.</p>}
          </div>
          <Button size="lg" onClick={() => void generate()} loading={busy} disabled={!gen.ok || !!blocked} className="w-full shrink-0 sm:w-auto">
            <Sparkles className="size-4" /> Generate
          </Button>
        </div>
      </div>
    </Panel>
  );
}
