"use client";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/shadcn/select";
import { REEL_NAMES_MAX, REEL_NAMES_MIN } from "@/lib/name-reels/plan";

const RANDOM = "random";
const COUNTS = Array.from({ length: REEL_NAMES_MAX - REEL_NAMES_MIN + 1 }, (_, i) => REEL_NAMES_MIN + i);
export const RANDOM_LABEL = `Random (${REEL_NAMES_MIN} to ${REEL_NAMES_MAX})`;

/**
 * Settings > Reels: how many names a new reel gets, 15 to 30, or Random (each reel picks 15 to 30). The voice says each
 * name only and its meaning shows on screen, so even 30 names stay under Facebook's 90 seconds.
 */
export function ReelNameCount({ value, onChange, available }: {
  /** The count as chosen in the form; null = Random. */
  value: number | null; onChange: (v: number | null) => void;
  /** The database has the column (migration 027). */
  available: boolean;
}) {
  return (
    <div className="space-y-1">
      <span id="reel-name-count-label" className="text-xs font-semibold text-muted">Names per reel</span>
      <Select value={value === null ? RANDOM : String(value)} disabled={!available} onValueChange={(v) => onChange(v === RANDOM ? null : Number(v))}>
        <SelectTrigger aria-labelledby="reel-name-count-label" className="mt-1 w-full font-semibold sm:w-64">
          <SelectValue>{value === null ? RANDOM_LABEL : `${value} names`}</SelectValue>
        </SelectTrigger>
        <SelectContent position="popper" collisionPadding={{ top: 8, bottom: 80 }} className="max-h-[min(20rem,var(--radix-select-content-available-height))]">
          <SelectItem value={RANDOM}>{RANDOM_LABEL}</SelectItem>
          {COUNTS.map((n) => <SelectItem key={n} value={String(n)}>{n} names</SelectItem>)}
        </SelectContent>
      </Select>
      <p className="text-xs text-muted">{available
        ? "Each new reel gets this many names. The voice says each name, and its meaning shows on screen. 15 names make a reel of about 55 seconds, 30 names about 80 seconds."
        : "Names per reel need the database update first (run supabase/migrations/027_reel_name_count.sql)."}</p>
    </div>
  );
}
