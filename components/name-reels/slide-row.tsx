"use client";
import { useState } from "react";
import { RefreshCw, Shuffle } from "lucide-react";
import { toast } from "sonner";
import type { NameReelSlideRow } from "@/lib/db/types";
import { Button } from "@/components/ui/button";
import { FadeImage } from "@/components/ui/fade-image";
import { Input } from "@/components/ui/shadcn/input";
import { callAction } from "@/lib/actions/call";
import { remakeReelPhotoAction, setSayAsAction, swapReelNameAction } from "@/lib/actions/name-reels";
import { sayAsProblem } from "@/lib/name-reels/plan";

export const SWAP_WAIT = "Picking a new name. This can take up to a minute.";
export const SWAPPED = "Name swapped. Press Rewrite caption so the caption matches.";

/** One slide of a reel: its photo, what it says, and the changes the owner can make (a new name, a new photo, how to say it). */
export function SlideRow({ slide, photoUrl, locked, working, onWorking, filesRemoved = false }: {
  slide: NameReelSlideRow;
  /** The signed URL of the slide's photo (none until it is made). */
  photoUrl?: string;
  /** The reel is on Facebook (or going there, or may be there): the slide cannot be changed. */
  locked: boolean;
  /** The reel's files were cleaned up from storage after posting: only the hook photo is still there. */
  filesRemoved?: boolean;
  /** The id of the slide being changed now (one change at a time per reel). */
  working: string | null;
  onWorking: (id: string | null) => void;
}) {
  const isName = slide.kind === "name";
  const kindLabel = slide.kind === "hook" ? "Opening slide" : "Closing slide";
  const [sayAs, setSayAs] = useState(slide.say_as ?? "");
  const typed = sayAs.trim();
  const problem = typed ? sayAsProblem(typed) : null;
  const changed = typed !== (slide.say_as ?? "");
  const here = working === slide.id;
  const disabled = locked || working !== null;
  const [swapping, setSwapping] = useState(false);
  const photoGone = filesRemoved && slide.kind !== "hook";

  const run = async (fn: () => ReturnType<typeof swapReelNameAction>, ok: string) => {
    onWorking(slide.id);
    const r = await callAction(fn);
    onWorking(null);
    if (r.ok) toast.success(ok); else toast.error(r.error);
    return r.ok;
  };
  const swap = async () => {
    setSwapping(true);
    await run(() => swapReelNameAction(slide.id), SWAPPED);
    setSwapping(false);
  };

  return (
    <li className="flex gap-3 rounded-2xl border border-line bg-surface p-3">
      <div className="relative aspect-[9/16] w-16 shrink-0 self-start overflow-hidden rounded-lg bg-surface-2 sm:w-20">
        {photoGone ? <div className="size-full bg-surface-2" title="Removed from storage after posting" />
          : slide.photo_path ? <FadeImage src={photoUrl} /> : <div className="size-full shimmer animate-shimmer" />}
      </div>
      <div className="min-w-0 flex-1 space-y-2">
        <div>
          <div className="text-xs font-semibold text-muted">{isName ? `Name ${slide.position}` : kindLabel}</div>
          {isName
            ? <><div className="font-semibold text-ink">{slide.name}</div><div className="text-sm text-muted">{slide.meaning}</div></>
            : <div className="text-sm text-ink">{slide.spoken}</div>}
        </div>
        {isName && (
          <div className="flex flex-wrap items-start gap-2">
            <div className="min-w-0 flex-1 basis-40">
              <label className="block"><span className="text-xs font-semibold text-muted">Say it as</span>
                <Input value={sayAs} onChange={(e) => setSayAs(e.target.value)} disabled={disabled} placeholder="How to say it, if the voice gets it wrong"
                  aria-invalid={!!problem || undefined} autoCapitalize="none" autoCorrect="off" spellCheck={false} className="mt-1" /></label>
              {problem && <p role="alert" className="mt-1 text-xs font-semibold text-bad">{problem}</p>}
            </div>
            <Button variant="subtle" size="sm" className="mt-5" disabled={disabled || !changed || !!problem} loading={here && changed}
              aria-label={`Save how to say ${slide.name}`}
              onClick={() => void run(() => setSayAsAction(slide.id, typed || null), typed ? "Saved. The voice line is made again." : "Saved. The name is said as spelled.")}>Save</Button>
          </div>
        )}
        <div className="flex flex-wrap gap-2">
          {isName && (
            <Button variant="subtle" size="sm" disabled={disabled} loading={swapping} aria-label={`Swap name ${slide.name}`}
              onClick={() => void swap()}>{!swapping && <Shuffle className="size-4" aria-hidden />} Swap name</Button>
          )}
          <Button variant="subtle" size="sm" disabled={disabled} aria-label={`Remake photo of ${isName ? slide.name : kindLabel.toLowerCase()}`}
            onClick={() => void run(() => remakeReelPhotoAction(slide.id), "Making a new photo…")}><RefreshCw className="size-4" aria-hidden /> Remake photo</Button>
        </div>
        {swapping && <p role="status" className="text-xs text-muted">{SWAP_WAIT}</p>}
      </div>
    </li>
  );
}
