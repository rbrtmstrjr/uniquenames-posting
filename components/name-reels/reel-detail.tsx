"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { ArrowLeft, Loader2, RotateCcw, Sparkles, Trash2 } from "lucide-react";
import { toast } from "sonner";
import type { NameReelRow, NameReelSlideRow } from "@/lib/db/types";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Panel } from "@/components/ui/panel";
import { Textarea } from "@/components/ui/shadcn/textarea";
import { ReelProgress } from "./reel-progress";
import { ReelStatusChip } from "./reel-list";
import { SlideRow } from "./slide-row";
import { ReelFacebookPanel } from "./reel-facebook-panel";
import { createClient } from "@/lib/supabase/client";
import { useRealtimeRows } from "@/lib/realtime/use-table";
import { useSignedUrls } from "@/lib/realtime/signed-urls";
import { useNow } from "@/lib/realtime/hooks";
import { callAction, optimistic } from "@/lib/actions/call";
import { deleteReelAction, retryReelAction, rewriteReelCaptionAction, saveReelCaptionAction } from "@/lib/actions/name-reels";
import { canDeleteReel, onFacebook, reelChip, reelProgress } from "@/lib/name-reels/progress";

const byPosition = (a: NameReelSlideRow, b: NameReelSlideRow) => a.position - b.position;
export const VIDEO_REMOVED = "The video was removed from storage 2 days after posting. Your PC copy is in OneDrive\\Pictures\\Unique Names\\Reels.";

/** The reel's caption: saved when the box loses focus or Save is pressed; Rewrite asks for a new one. Stays editable on Facebook. */
function ReelCaption({ reelId, initial, onText }: { reelId: string; initial: string; onText: (text: string) => void }) {
  const [text, setText] = useState(initial);
  useEffect(() => onText(text), [text, onText]);
  const [saved, setSaved] = useState(initial);
  const [saving, setSaving] = useState(false);
  const [rewriting, setRewriting] = useState(false);
  // The last save in flight, so Rewrite never races an edit's save.
  const pendingSave = useRef<Promise<unknown>>(Promise.resolve());

  const persist = (value: string, previous: string) => {
    const run = (async () => {
      setSaving(true);
      const r = await optimistic(() => setSaved(value), () => setSaved(previous), () => saveReelCaptionAction(reelId, value));
      setSaving(false);
      if (!r.ok) toast.error(r.error); else toast.success("Caption saved");
    })();
    pendingSave.current = run;
    return run;
  };
  const save = () => { if (text !== saved) void persist(text, saved); };
  const rewrite = async () => {
    if (rewriting) return;
    setRewriting(true);
    await pendingSave.current;
    const r = await callAction(() => rewriteReelCaptionAction(reelId));
    setRewriting(false);
    if (!r.ok) { toast.error(r.error); return; }
    setText(r.caption);
    setSaved(r.caption);
    toast.success("New caption written");
  };
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <label htmlFor="reel-caption" className="text-xs font-bold uppercase tracking-[.08em] text-muted">Caption</label>
        <span className="inline-flex items-center gap-1 text-xs text-muted" role="status" aria-live="polite">
          {rewriting ? <><Loader2 className="size-3 animate-spin" aria-hidden /> Writing…</>
            : saving ? <><Loader2 className="size-3 animate-spin" aria-hidden /> Saving…</> : text !== saved ? "Unsaved" : null}
        </span>
      </div>
      <Textarea id="reel-caption" value={text} onChange={(e) => setText(e.target.value)} onBlur={save} rows={5} readOnly={rewriting}
        className="min-h-32 resize-y leading-relaxed read-only:opacity-70" />
      <div className="flex flex-wrap gap-2">
        <Button variant="subtle" size="sm" onClick={save} disabled={rewriting || text === saved}>Save</Button>
        <Button variant="subtle" size="sm" onClick={() => void rewrite()} loading={rewriting}>{!rewriting && <Sparkles className="size-4" aria-hidden />} Rewrite caption</Button>
      </div>
    </div>
  );
}

const dateOf = (iso: string) => new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Manila", weekday: "short", month: "short", day: "numeric" }).format(new Date(iso));

export function ReelDetail({ reel: initialReel, initialSlides, facebookConnected = false }: { reel: NameReelRow; initialSlides: NameReelSlideRow[]; facebookConnected?: boolean }) {
  const router = useRouter();
  const initialReels = useMemo(() => [initialReel], [initialReel]);
  const [reels, setReels] = useRealtimeRows<NameReelRow>("name_reels", initialReels, { key: `reel-${initialReel.id}`, filter: `id=eq.${initialReel.id}` });
  const refetchSlides = useCallback(async () => {
    const { data, error } = await createClient().from("name_reel_slides").select("*").eq("reel_id", initialReel.id);
    return error ? null : ((data ?? []) as NameReelSlideRow[]);
  }, [initialReel.id]);
  const [slides] = useRealtimeRows<NameReelSlideRow>("name_reel_slides", initialSlides, { key: `reel-slides-${initialReel.id}`, filter: `reel_id=eq.${initialReel.id}`, sort: byPosition, refetch: refetchSlides });
  const reel = reels[0] ?? initialReel;
  const patchReel = useCallback((p: Partial<NameReelRow>) => setReels((prev) => prev.map((x) => (x.id === initialReel.id ? { ...x, ...p } : x))), [setReels, initialReel.id]);
  const [captionDraft, setCaptionDraft] = useState(initialReel.caption ?? "");
  const now = useNow(30_000);
  // Cleaned up 2 days after posting: only the hook photo is still in storage (the PC keeps the video).
  const filesRemoved = !!reel.files_removed_at;
  const urlFor = useSignedUrls([...slides.map((s) => (filesRemoved && s.kind !== "hook" ? null : s.photo_path)), filesRemoved ? null : reel.video_path], "name-reels");
  const progress = reelProgress(reel, slides);
  const chip = reelChip(reel, progress, now);
  const locked = onFacebook(reel);
  const videoUrl = !filesRemoved && reel.status === "ready" && reel.video_path ? urlFor(reel.video_path) : undefined;
  const [working, setWorking] = useState<string | null>(null);
  const [retrying, setRetrying] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const retry = async () => {
    setRetrying(true);
    const r = await callAction(() => retryReelAction(reel.id));
    setRetrying(false);
    if (r.ok) toast.success("Trying again…"); else toast.error(r.error);
  };
  const remove = async () => {
    setDeleting(true);
    const r = await callAction(() => deleteReelAction(reel.id));
    setDeleting(false);
    if (!r.ok) { toast.error(r.error); return; }
    toast.success("Reel deleted");
    router.push("/reels");
  };

  return (
    <div className="space-y-4">
      <Link href="/reels" className="inline-flex min-h-11 items-center gap-1.5 text-sm font-semibold text-muted hover:text-ink"><ArrowLeft className="size-4" /> Reels</Link>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl text-ink sm:text-3xl">{reel.title}</h1>
          <p className="mt-1 text-sm text-muted">{dateOf(reel.created_at)} · {reel.gender === "girl" ? "Girl" : "Boy"} · {reel.style === "single" ? "Single" : "Two-word"}</p>
        </div>
        <ReelStatusChip chip={chip} />
      </div>

      <Panel title="Progress">
        <div className="space-y-3">
          <ReelProgress progress={progress} working={reel.status === "making"} />
          {reel.status === "attention" && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-bad/30 bg-bad/10 p-3 text-sm text-bad">
              <span>{reel.error ?? "Something went wrong while making this reel."}</span>
              <Button variant="danger" size="sm" loading={retrying} onClick={() => void retry()}><RotateCcw className="size-4" aria-hidden /> Try again</Button>
            </div>
          )}
          {reel.status === "making" && <p className="text-xs text-muted">Your PC makes the voice, photos, music and video. This page updates by itself.</p>}
        </div>
      </Panel>

      <div className="grid gap-4 lg:grid-cols-[1fr_340px]">
        <Panel title="Slides">
          {locked && <p className="mb-3 text-xs font-semibold text-warn-text">This reel is on Facebook, scheduled, or may already be there, so its slides can&apos;t be changed.</p>}
          <ul className="space-y-2.5">
            {slides.map((s) => (
              <SlideRow key={`${s.id}:${s.version}`} slide={s} photoUrl={urlFor(s.photo_path)} locked={locked} working={working} onWorking={setWorking}
                filesRemoved={filesRemoved} />
            ))}
          </ul>
        </Panel>

        <div className="space-y-4 lg:sticky lg:top-20 lg:self-start">
          <Panel title="Preview">
            {videoUrl
              ? <video key={reel.video_path} src={videoUrl} controls playsInline preload="metadata" className="mx-auto aspect-[9/16] max-h-[70vh] w-auto rounded-xl bg-black" />
              : <div className="mx-auto grid aspect-[9/16] max-h-[70vh] w-full max-w-60 place-items-center rounded-xl bg-surface-2 p-4 text-center text-sm text-muted">
                {filesRemoved ? VIDEO_REMOVED : reel.status === "making" ? "The video shows here when it is ready." : reel.status === "attention" ? "There is no video yet." : "Loading the video…"}
              </div>}
          </Panel>
          <Panel title="Facebook">
            <div className="space-y-4">
              <ReelFacebookPanel reel={reel} caption={captionDraft} connected={facebookConnected} onPatch={patchReel} />
              <ReelCaption reelId={reel.id} initial={reel.caption ?? ""} onText={setCaptionDraft} />
            </div>
          </Panel>
          {canDeleteReel(reel) && (
            <Button variant="danger" size="sm" onClick={() => setConfirmDelete(true)}><Trash2 className="size-4" /> Delete reel</Button>
          )}
        </div>
      </div>

      <Dialog open={confirmDelete} onOpenChange={setConfirmDelete} title="Delete this reel?"
        description="Its photos, voice lines, music and video are deleted, and its names go back on the list.">
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={() => setConfirmDelete(false)}>Keep it</Button>
          <Button variant="danger" loading={deleting} onClick={() => void remove()}>Delete reel</Button>
        </div>
      </Dialog>
    </div>
  );
}
