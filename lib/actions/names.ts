"use server";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import type { Gender, NameStyle } from "@/lib/db/types";
import { validateName } from "./validate";
import { UUID_RE, badIds, chunks, dedupeNames, nameKey, normalizeName, styleOf } from "./helpers";
import { isMeaningCategory, type MeaningCategory } from "@/lib/names/categories";
import { missing018 } from "@/lib/pdf/migration";
import { US_NOTE, usGateOn } from "@/lib/names/us-list";
import { CHECKABLE, readCheckableNames, usCleanupPlan } from "@/lib/names/us-cleanup";
import { bulkFail, fail, requireOwner, type ActionResult, type BulkResult } from "./result";

// `style` is accepted for caller convenience but always derived from the name itself.
export async function addNamesAction(rows: { name: string; meaning: string; gender: Gender; style?: NameStyle }[]): Promise<ActionResult<{ added: number; skipped: string[] }>> {
  await requireOwner();
  if (!rows.length) return fail("Nothing to add.");
  if (rows.length > 1000) return fail("Add at most 1000 names at a time.");
  for (const r of rows) { const bad = validateName(r.name, r.meaning); if (bad) return fail(`${r.name}: ${bad}`); }
  const sb = await createClient();
  // Only look up the incoming names (a full-table select is capped at 1000 rows).
  const keys = [...new Set(rows.map((r) => nameKey(r.name)))];
  const have = new Set<string>();
  for (let i = 0; i < keys.length; i += 50) {
    const chunk = keys.slice(i, i + 50);
    const { data: hit, error: qe } = await sb.from("names").select("name").or(chunk.map((k) => `name.ilike."${k}"`).join(","));
    if (qe) return fail(qe.message);
    for (const h of hit ?? []) have.add(nameKey(h.name as string));
  }
  const { fresh: picked, skipped } = dedupeNames(rows, have);
  const fresh = picked.map((r) => ({ name: normalizeName(r.name), meaning: r.meaning.trim().toLowerCase(), gender: r.gender, style: styleOf(r.name) }));
  if (fresh.length) {
    const { error } = await sb.from("names").insert(fresh);
    if (error) return fail(error.message.includes("names_lower_name") ? "Some names were added at the same time. Try again." : error.message);
  }
  revalidatePath("/names");
  revalidatePath("/");
  return { ok: true, added: fresh.length, skipped };
}

export async function updateNameAction(id: string, v: { name: string; meaning: string; gender: Gender }): Promise<ActionResult> {
  await requireOwner();
  const bad = validateName(v.name, v.meaning);
  if (bad) return fail(bad);
  const sb = await createClient();
  const { data: row } = await sb.from("names").select("status").eq("id", id).single();
  if (!row) return fail("Name not found.");
  if (row.status === "reserved" || row.status === "used") return fail("This name is in a post. Edit it on the card instead, so the picture updates too.");
  const { error } = await sb.from("names").update({ name: normalizeName(v.name), meaning: v.meaning.trim().toLowerCase(), gender: v.gender, style: styleOf(v.name) }).eq("id", id);
  if (error) return fail(error.message.includes("names_lower_name") ? "That name is already in your list." : error.message);
  revalidatePath("/names");
  return { ok: true };
}

export async function setSkipAction(id: string, skip: boolean): Promise<ActionResult> {
  await requireOwner();
  const sb = await createClient();
  const { data, error } = await sb.from("names").update({ status: skip ? "skip" : "available" }).eq("id", id).in("status", skip ? ["available"] : ["skip"]).select("id");
  if (error) return fail(error.message);
  if (!data?.length) return fail(skip ? "Only available names can be skipped." : "This name is not marked Skip.");
  revalidatePath("/names");
  return { ok: true };
}

export async function deleteNameAction(id: string): Promise<ActionResult> {
  await requireOwner();
  const sb = await createClient();
  // Pending = an AI suggestion never used in a post, so deleting it is how it is rejected.
  const { data, error } = await sb.from("names").delete().eq("id", id).in("status", ["available", "skip", "pending"]).select("id");
  if (error) return fail(error.message);
  if (!data?.length) return fail("Names that were used in a post cannot be deleted. Mark it Skip instead.");
  revalidatePath("/names");
  return { ok: true };
}

/** A sanity cap only: any realistic "Approve all" fits; ids travel in chunks of 100. */
const MAX_BULK = 10000;

/**
 * Run one pending-only statement per chunk of ids. A later chunk failing does not hide the
 * earlier chunks' changes: the page is revalidated whenever anything changed.
 */
async function bulkPending(ids: string[], approve: boolean): Promise<BulkResult> {
  const bad = badIds(ids, MAX_BULK);
  if (bad) return fail(bad);
  const sb = await createClient();
  const done: string[] = [];
  let err: string | null = null;
  for (const part of chunks(ids, 100)) {
    const q = approve ? sb.from("names").update({ status: "available" }) : sb.from("names").delete();
    const { data, error } = await q.in("id", part).eq("status", "pending").select("id");
    if (error) { err = error.message; break; }
    for (const d of (data ?? []) as { id: string }[]) done.push(d.id);
  }
  const count = done.length;
  if (count) { revalidatePath("/names"); if (approve) revalidatePath("/"); }
  // The client keeps `done` rows in their new state and rolls back only the rest.
  if (err) return bulkFail(count ? `${err} (${count} were ${approve ? "approved" : "rejected"} before this.)` : err, done);
  if (!count) return fail("These suggestions were already handled. Reload the page.");
  return { ok: true, count };
}

/** Approve AI suggestions: pending -> available (now usable in posts). Only pending rows change. */
export async function approveNamesAction(ids: string[]): Promise<BulkResult> {
  await requireOwner();
  return bulkPending(ids, true);
}

/** Reject AI suggestions: deletes them. Only pending rows can be removed this way. */
export async function rejectNamesAction(ids: string[]): Promise<BulkResult> {
  await requireOwner();
  return bulkPending(ids, false);
}

/** Names > a name's meaning group in the PDF (migration 018); null = not sorted (the AI sorts it at the next export). */
export async function setNameCategoryAction(id: string, category: MeaningCategory | null): Promise<ActionResult> {
  await requireOwner();
  if (!UUID_RE.test(id)) return fail("Name not found.");
  if (category !== null && !isMeaningCategory(category)) return fail("Unknown group.");
  const sb = await createClient();
  const { data, error } = await sb.from("names").update({ meaning_category: category }).eq("id", id).select("id");
  if (error) return fail(missing018(error) ? "Run supabase/migrations/018_names_pdf.sql first." : error.message);
  if (!data?.length) return fail("Name not found.");
  revalidatePath("/names");
  return { ok: true };
}

const NOT_US_PACK = "This check is for Unique Names.";

/** Counts only: how many available or pending names are not US names (out of how many checked) and how many skipped ones can come back. Changes nothing. */
export async function usCheckPreviewAction(): Promise<ActionResult<{ skip: number; restore: number; checked: number }>> {
  await requireOwner();
  if (!usGateOn()) return fail(NOT_US_PACK);
  try {
    const { skip, restore, checked } = usCleanupPlan(await readCheckableNames(await createClient()));
    return { ok: true, skip: skip.length, restore: restore.length, checked };
  } catch (e) {
    return fail(e instanceof Error ? e.message : "Could not read the names.");
  }
}

/** Skip every available or pending non-US name (note "Not a US name") and bring back the skipped ones that pass now. Re-reads and re-plans; only those rows change. */
export async function usCheckApplyAction(): Promise<ActionResult<{ skipped: number; restored: number }>> {
  await requireOwner();
  if (!usGateOn()) return fail(NOT_US_PACK);
  const sb = await createClient();
  let skip: string[], restore: string[];
  try { ({ skip, restore } = usCleanupPlan(await readCheckableNames(sb))); } catch (e) { return fail(e instanceof Error ? e.message : "Could not read the names."); }
  let done = 0;
  for (const part of chunks(skip, 100)) { // 100 ids a request, like the other id lists (a long URL is refused)
    const { error } = await sb.from("names").update({ status: "skip", autopilot_note: US_NOTE }).in("id", part).in("status", CHECKABLE);
    if (error) { if (done) revalidatePath("/names"); return fail(done ? `${error.message} (${done} were skipped before this.)` : error.message); }
    done += part.length;
  }
  let restored = 0;
  for (const part of chunks(restore, 100)) {
    const { error } = await sb.from("names").update({ status: "available", autopilot_note: null }).in("id", part).eq("status", "skip").eq("autopilot_note", US_NOTE);
    if (error) { if (done || restored) revalidatePath("/names"); return fail(done || restored ? `${error.message} (${done} were skipped and ${restored} brought back before this.)` : error.message); }
    restored += part.length;
  }
  if (done || restored) { revalidatePath("/names"); revalidatePath("/"); }
  return { ok: true, skipped: done, restored };
}
