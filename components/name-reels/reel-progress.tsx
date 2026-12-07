"use client";
import { Check, Loader2 } from "lucide-react";
import { cn } from "@/lib/utils/cn";
import type { ReelProgress as Progress, ReelStep } from "@/lib/name-reels/progress";

/** Voice x/10, Photos x/10, Music, Video: the steps the PC works through, in order. */
export function ReelProgress({ progress, working }: { progress: Progress; working: boolean }) {
  const steps: { step: ReelStep; label: string; done: boolean }[] = [
    { step: "voice", label: `Voice ${progress.voice}/${progress.total}`, done: progress.voice >= progress.total },
    { step: "photos", label: `Photos ${progress.photos}/${progress.total}`, done: progress.photos >= progress.total },
    { step: "music", label: "Music", done: progress.music },
    { step: "video", label: "Video", done: progress.video },
  ];
  return (
    <ol aria-label="Progress" className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm font-semibold">
      {steps.map((s, i) => {
        const current = working && progress.step === s.step;
        return (
          <li key={s.step} aria-current={current ? "step" : undefined} className={cn("inline-flex items-center gap-1.5", s.done ? "text-ok" : current ? "text-accent" : "text-muted")}>
            {s.done ? <Check className="size-4" aria-hidden /> : current ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <span className="size-4" aria-hidden />}
            {s.label}
            {i < steps.length - 1 && <span aria-hidden className="ml-1 text-muted">→</span>}
          </li>
        );
      })}
    </ol>
  );
}
