import { notFound } from "next/navigation";
import { getReel } from "@/lib/data/name-reels";
import { facebookConfig } from "@/lib/facebook/graph";
import { ReelDetail } from "@/components/name-reels/reel-detail";

// "Rewrite caption" waits on the AI for a caption; swapping a name waits on the names step, which may run up to
// NAMES_DEADLINE_MS (240 s), so this matches /reels/new.
export const maxDuration = 300;

export default async function ReelPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const data = await getReel(id);
  if (!data) notFound();
  return <ReelDetail key={id} reel={data.reel} initialSlides={data.slides} facebookConnected={facebookConfig() !== null} />;
}
