"use client";
import Link from "next/link";
import { useMemo } from "react";
import { Clapperboard, Plus } from "lucide-react";
import type { NameReelRow } from "@/lib/db/types";
import { Badge } from "@/components/ui/badge";
import { Empty } from "@/components/ui/empty";
import { FadeImage } from "@/components/ui/fade-image";
import { useSignedUrls } from "@/lib/realtime/signed-urls";
import { useRealtimeRows } from "@/lib/realtime/use-table";
import { useNow } from "@/lib/realtime/hooks";
import { manilaLabel } from "@/lib/facebook/schedule";
import { reelChip, reelProgress, STEP_LABEL, type ListSlide, type ReelChip } from "@/lib/name-reels/progress";

const newest = (a: NameReelRow, b: NameReelRow) => b.created_at.localeCompare(a.created_at);

export function ReelStatusChip({ chip }: { chip: ReelChip }) {
  switch (chip.kind) {
    case "making": return <Badge tone="accent" pulse>{`Making…${chip.step ? ` (${STEP_LABEL[chip.step]})` : ""}`}</Badge>;
    case "ready": return <Badge tone="ok">Ready</Badge>;
    case "attention": return <Badge tone="bad">Needs attention</Badge>;
    case "posting": return <Badge tone="accent" pulse>Posting…</Badge>;
    case "scheduled": return <Badge tone="accent">{`Scheduled for ${manilaLabel(chip.at)}`}</Badge>;
    case "posted": return <Badge tone="muted">Posted</Badge>;
  }
}

const dateOf = (iso: string) => new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Manila", month: "short", day: "numeric" }).format(new Date(iso));

export function ReelList({ reels: initialReels, slides: initialSlides }: { reels: NameReelRow[]; slides: ListSlide[] }) {
  const [reels] = useRealtimeRows<NameReelRow>("name_reels", initialReels, { key: "reel-list", sort: newest });
  const [slides] = useRealtimeRows<ListSlide>("name_reel_slides", initialSlides, { key: "reel-list-slides" });
  const now = useNow(30_000);
  const byReel = useMemo(() => {
    const m = new Map<string, ListSlide[]>();
    for (const s of slides) m.set(s.reel_id, [...(m.get(s.reel_id) ?? []), s]);
    return m;
  }, [slides]);
  const hookPhoto = (id: string) => (byReel.get(id) ?? []).find((s) => s.position === 0)?.photo_path ?? null;
  const urlFor = useSignedUrls(reels.map((r) => hookPhoto(r.id)), "name-reels");

  if (!reels.length) {
    return <Empty icon={<Clapperboard className="size-6" />} title="No reels yet" text="Make your first one."
      action={<Link href="/reels/new" className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-accent px-4 text-sm font-bold text-accent-ink"><Plus className="size-4" /> New reel</Link>} />;
  }
  return (
    <ul className="grid gap-3 md:grid-cols-2">
      {reels.map((r) => {
        const photo = hookPhoto(r.id);
        const chip = reelChip(r, reelProgress(r, byReel.get(r.id) ?? []), now);
        return (
          <li key={r.id}>
            <Link href={`/reels/${r.id}`} className="flex gap-3 rounded-2xl border border-line bg-surface p-3 shadow-soft transition hover:border-accent/40">
              <div className="relative aspect-[9/16] w-16 shrink-0 overflow-hidden rounded-lg bg-surface-2">
                {photo ? <FadeImage src={urlFor(photo)} /> : <div className="size-full shimmer animate-shimmer" />}
              </div>
              <div className="min-w-0 flex-1 space-y-1.5">
                <div className="font-semibold text-ink">{r.title}</div>
                <div className="text-xs text-muted">{dateOf(r.created_at)} · {r.gender === "girl" ? "Girl" : "Boy"} · {r.style === "single" ? "Single" : "Two-word"}</div>
                <ReelStatusChip chip={chip} />
              </div>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
