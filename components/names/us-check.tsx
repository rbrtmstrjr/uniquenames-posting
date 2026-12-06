"use client";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { usCheckApplyAction, usCheckPreviewAction } from "@/lib/actions/names";
import { callAction } from "@/lib/actions/call";

type Step = { kind: "idle" } | { kind: "confirm"; skip: number; restore: number; checked: number } | { kind: "done"; text: string };

/** "1 name isn't a US name." / "12 names aren't US names." */
const notUs = (n: number) => (n === 1 ? "1 name isn't a US name." : `${n} names aren't US names.`);
/** "1 skipped name can come back." / "4 skipped names can come back." */
const comeBack = (m: number) => (m === 1 ? "1 skipped name can come back." : `${m} skipped names can come back.`);

/** One press checks every available and pending name against the US list; the owner confirms before anything is skipped. */
export function UsCheck() {
  const [step, setStep] = useState<Step>({ kind: "idle" });
  const [busy, setBusy] = useState(false);

  const check = async () => {
    setBusy(true);
    const r = await callAction(() => usCheckPreviewAction());
    setBusy(false);
    if (!r.ok) { toast.error(r.error); return; }
    setStep(r.skip === 0 && r.restore === 0 ? { kind: "done", text: "Every available name is a US name." } : { kind: "confirm", skip: r.skip, restore: r.restore, checked: r.checked });
  };
  const apply = async () => {
    setBusy(true);
    const r = await callAction(() => usCheckApplyAction());
    setBusy(false);
    if (!r.ok) { toast.error(r.error); return; }
    setStep({ kind: "done", text: `${r.skipped} name${r.skipped === 1 ? "" : "s"} skipped, ${r.restored} brought back.` });
  };

  return (
    <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-line bg-surface px-4 py-2">
      {step.kind === "confirm" ? (
        <>
          <p role="status" className="mr-auto text-sm text-ink">{[step.skip > 0 && notUs(step.skip), step.restore > 0 && comeBack(step.restore)].filter(Boolean).join(" ")} ({step.checked} checked) Apply?</p>
          <Button size="sm" onClick={apply} loading={busy}>Apply</Button>
          <Button size="sm" variant="ghost" disabled={busy} onClick={() => setStep({ kind: "idle" })}>Cancel</Button>
        </>
      ) : (
        <>
          <p className="mr-auto text-sm text-muted">{step.kind === "done" ? step.text : "Common and modern names for the US, Canada, the UK and Australia. The check also brings back skipped names that pass now."}</p>
          <Button size="sm" variant="subtle" onClick={check} loading={busy}>Check names against the US list</Button>
        </>
      )}
    </div>
  );
}
