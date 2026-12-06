import Link from "next/link";
import { Plus } from "lucide-react";
import { listReelItems } from "@/lib/data/name-reels";
import { ReelList } from "@/components/name-reels/reel-list";
import { PageHeader } from "@/components/ui/page-header";

export default async function ReelsPage() {
  const { reels, slides } = await listReelItems();
  return (
    <>
      <PageHeader title="Reels" subtitle="Slideshow reels of baby names, read aloud. Your PC makes them."
        action={<Link href="/reels/new" className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-accent px-4 text-sm font-bold text-accent-ink shadow-soft"><Plus className="size-4" aria-hidden /> New reel</Link>} />
      <ReelList reels={reels} slides={slides} />
    </>
  );
}
