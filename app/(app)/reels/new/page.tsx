import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { getNewReelData } from "@/lib/data/name-reels";
import { NewReelForm } from "@/components/name-reels/new-reel-form";
import { PageHeader } from "@/components/ui/page-header";

// Generate waits for the names step (suggestions and checks take minutes): the action may run up to 300 s.
export const maxDuration = 300;

export default async function NewReelPage() {
  const d = await getNewReelData();
  return (
    <>
      <Link href="/reels" className="mb-2 inline-flex min-h-11 items-center gap-1.5 text-sm font-semibold text-muted hover:text-ink"><ArrowLeft className="size-4" /> Reels</Link>
      <PageHeader title="New reel" subtitle="Pick the names and the look. Your PC then makes the voice, photos, music and video." />
      <NewReelForm themes={d.themes} nameThemes={d.nameThemes} hasVoice={d.hasVoice} nameCount={d.nameCount} />
    </>
  );
}
