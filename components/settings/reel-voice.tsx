"use client";
import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { ExternalLink, Play, RotateCcw } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/shadcn/input";
import { voiceIdProblem } from "@/lib/actions/validate";
import { retryVoiceSampleAction } from "@/lib/actions/settings";
import { callAction } from "@/lib/actions/call";
import { useSignedUrls } from "@/lib/realtime/signed-urls";
import type { SettingsRow } from "@/lib/db/types";

export const VOICE_LIBRARY_URL = "https://elevenlabs.io/app/voice-library";
export const SAMPLE_WAITING = "Your PC is making a sample… (it needs the worker running)";

/**
 * Settings > Reels: the ElevenLabs voice the reels are read in. The PC makes a short sample as soon as the saved voice
 * changes; Play sample plays it once it is for the voice that is saved now. When the PC could not make it, the reason
 * shows with Try again (the PC then makes it again). The ElevenLabs key itself lives on the PC.
 */
export function ReelVoice({ value, onChange, available, saved }: {
  /** The voice ID as typed in the form. */
  value: string; onChange: (v: string) => void;
  /** The database has the Name Reels columns (migration 026). */
  available: boolean;
  /** The settings as saved: the voice and its sample. */
  saved: Pick<SettingsRow, "elevenlabs_voice_id" | "voice_sample_path" | "voice_sample_voice_id" | "voice_sample_error">;
}) {
  const router = useRouter();
  const audio = useRef<HTMLAudioElement>(null);
  const [retrying, setRetrying] = useState(false);
  // Try again went through for these saved settings: the error is hidden until the refresh brings the new ones.
  const [askedFor, setAskedFor] = useState<object | null>(null);
  const problem = voiceIdProblem(value);
  const savedId = saved.elevenlabs_voice_id ?? null;
  const sampleReady = !!savedId && !!saved.voice_sample_path && saved.voice_sample_voice_id === savedId;
  const sampleError = !!savedId && saved.voice_sample_voice_id === savedId && askedFor !== saved ? saved.voice_sample_error ?? null : null;
  const tryAgain = async () => {
    setRetrying(true);
    const r = await callAction(() => retryVoiceSampleAction());
    setRetrying(false);
    if (!r.ok) { toast.error(r.error); return; }
    setAskedFor(saved);
    router.refresh();
  };
  const urlFor = useSignedUrls([sampleReady ? saved.voice_sample_path : null], "name-reels");
  const url = sampleReady ? urlFor(saved.voice_sample_path) : undefined;

  return (
    <div className="space-y-3">
      <label className="block"><span className="text-xs font-semibold text-muted">ElevenLabs voice ID</span>
        <Input value={value} disabled={!available} onChange={(e) => onChange(e.target.value)} className="mt-1" aria-invalid={!!problem || undefined}
          autoCapitalize="none" autoCorrect="off" spellCheck={false} placeholder="For example 21m00Tcm4TlvDq8ikWAM" /></label>
      {problem && <p role="alert" className="text-xs font-semibold text-bad">{problem}</p>}
      <p className="text-xs text-muted">
        {available
          ? <>Pick a voice in the <a href={VOICE_LIBRARY_URL} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-semibold text-accent hover:underline">ElevenLabs voice library <ExternalLink className="size-3" aria-hidden /></a>, add it to your voices, copy its voice ID and paste it here. Every reel is read in this voice.</>
          : "Reels need the database update first (run supabase/migrations/026_name_reels.sql)."}
      </p>
      {available && savedId && (
        <div className="flex flex-wrap items-center gap-2">
          {sampleReady ? (
            <>
              <Button variant="subtle" size="sm" disabled={!url} onClick={() => { void audio.current?.play(); }}><Play className="size-4" aria-hidden /> Play sample</Button>
              {url && <audio ref={audio} src={url} preload="none" />}
            </>
          ) : sampleError ? (
            <>
              <p role="alert" className="w-full text-xs font-semibold text-bad">Your PC couldn&apos;t make a sample: {sampleError}</p>
              <Button variant="subtle" size="sm" loading={retrying} onClick={() => void tryAgain()}><RotateCcw className="size-4" aria-hidden /> Try again</Button>
            </>
          ) : (
            <>
              <p role="status" className="text-xs text-muted">{SAMPLE_WAITING}</p>
              <Button variant="ghost" size="sm" onClick={() => router.refresh()}>Check again</Button>
            </>
          )}
        </div>
      )}
      <p className="text-xs text-muted">Your ElevenLabs key goes in worker.env on your PC, never here.</p>
    </div>
  );
}
