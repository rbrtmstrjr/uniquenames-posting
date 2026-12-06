import { notFound } from "next/navigation";
import { getReel } from "@/lib/data/name-reels";
import { ReelDetail } from "@/components/name-reels/reel-detail";

// "Rewrite caption" waits on the AI for a caption; swapping a name waits on the names step (a few seconds to a minute).
export const maxDuration = 120;

export default async function ReelPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const data = await getReel(id);
  if (!data) notFound();
  return <ReelDetail key={id} reel={data.reel} initialSlides={data.slides} />;
}
