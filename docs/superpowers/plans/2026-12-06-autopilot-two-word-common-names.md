# Autopilot Two-Word Posts and Common Names: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:**
- US names become "common and modern": ranks 1–2,000, with the top 100 allowed and gentler AI and judge rules.
- The Names-page check brings back passing "Not a US name" names.
- Autopilot makes two-word posts by default, with single names on about 1 post in 4.

**Architecture:**
- Task 1 changes the US range and rules: `lib/names/us-list.ts`, the pack prompts, the judge and the cleanup.
- Task 2 adds the per-post style: `lib/autopilot/plan.ts` (pure), used by the names step, the wiring, the engine
  and the Autopilot page.
- No migration.

**Tech Stack:** Next.js 16, Supabase, vitest.

**Spec:** `docs/superpowers/specs/2026-12-06-autopilot-two-word-common-names-design.md` (approved; it governs).
Branch: `feature/autopilot-two-word`.

## Global Constraints
- Unique Names only. Name Nest must stay byte-identical: its pack snapshot must not change, and shared code changes
  sit behind `usGateOn()` or pack data.
- No client component imports `@/lib/names/us-list`. `lib/autopilot/plan.ts` and `lib/ai/suggest-filter.ts` are
  client-imported, so never import us-list there.
- Single-name range: rank 1 to 2,000. Short letters widen to 5,000. Skip rule: fewer than 16 names ranked
  1–2,000 for either gender (Q, U and X with the real list).
- Two-word: both words in the top 5,000; no top-100 floor.
- The note is exactly "Not a US name". Restoring sets `status = 'available'` and `autopilot_note = null`.
- Batches of 100 ids, never one request per name.
- Style per Autopilot post: single when `hash(day + "|" + slot) % 4 === 0`, otherwise two-word. It is
  deterministic, with no new column.
- On this Windows PC vitest only starts under PowerShell: `npx vitest run <files>`, `npm test`,
  `npx tsc --noEmit`, `npm run lint`.
- The owner has unrelated uncommitted edits (.gitignore, eslint.config.mjs, tsconfig.json, reels3d/, untracked
  files). `git add` explicit paths only. Commit messages end with a blank line and
  `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- AGENTS.md: never export plain helpers from a "use server" file.

---

### Task 1: Common and modern names

**Files:**
- `lib/names/us-list.ts`
- `packs/unique-names/suggest.ts`
- `lib/autopilot/judge-names.ts`
- `lib/names/us-cleanup.ts`
- `lib/actions/names.ts`
- `components/names/us-check.tsx`
- `components/names/names-table.tsx`
- docs: README.md and docs/SETUP.md, "US names" section
- tests: `tests/us-list.test.ts`, `tests/us-names-suggest.test.ts`, `tests/us-cleanup.test.ts`,
  `tests/us-check.test.tsx`, `tests/pack-snapshots.test.ts` (Unique Names only)

**Interfaces:**
- `US_MIN_RANK = 1`.
- `isUsTwoWord` keeps the top-5,000 bound for both words and drops the first word's ≥ 101 floor.
- `usPool` counts ranks 1 to 2,000.
- `usCandidates` starts at rank 1.
- `usCleanupPlan(rows)` returns `{ skip: string[]; restore: string[]; checked: number }`. A row goes to `restore`
  when its status is `skip`, its `autopilot_note === US_NOTE`, and it passes the US rule for its style.
- `readCheckableNames` also reads `status = 'skip'` rows with that note.
- `usCheckPreviewAction` returns `{ skip, restore, checked }`.
- `usCheckApplyAction` returns `{ skipped, restored }`:
  - restore update: `{ status: "available", autopilot_note: null }`, guarded with `.eq("status","skip").eq("autopilot_note", US_NOTE)`;
  - chunks of 100.

- [ ] **Step 1 (tests first, see them fail):**
  - us-list (fixture and real data):
    - "Olivia" (girl, top 10) passes;
    - "Olivia Rose" passes `isUsTwoWord`;
    - the real-list skip set is still exactly Q, U, X (if the real data changes that set, assert what it is and
      say so);
    - `usCandidates` includes a top-100 name.
  - Prompts:
    - no Unique Names suggest system contains "top 100";
    - each contains "Common and modern" (names and letter systems) and "Caribbean";
    - the initials system no longer has the "Never use a name in the US top 100" rule.
  - Judge:
    - contains "looks weird, or is an odd spelling of a common name";
    - contains "Caribbean (like Jamaican)";
    - no longer contains "so rare that almost nobody has it".
  - Cleanup:
    - a "Not a US name" skip that now passes goes to `restore`;
    - a failing one stays out of both lists;
    - a skip with another note, or no note, is ignored;
    - apply sends the restore update with its guard in chunks of 100;
    - the preview text shows "{n} names aren't US names." and "{m} skipped names can come back." (both only when
      non-zero; "Every available name is a US name." when both are zero), with correct singular forms;
    - the result text: "{n} names skipped, {m} brought back."
  - Names table: a top-100 single name shows "US #5", with no "too common".

- [ ] **Step 2: Implement.**
  - In packs/unique-names/suggest.ts:
    - replace the "Uncommon but known: ..." line with exactly
      `"Common and modern: names parents in the US, Canada, the UK and Australia love and give today; popular names are welcome. Never odd spellings of a common name (like Jaxxon or Xzavier), never made-up names.",`;
    - remove ", never in the US top 100 for that gender" from the audience lines (keep the sentence otherwise);
    - delete the initials system's "Never use a name in the US top 100 for that gender, or a classic every mom
      already knows ... for EITHER word" rule;
    - change "or Africa" to "Africa or the Caribbean" in the origin wording.
  - In judge-names.ts:
    - replace `"- it is made up, misspelled, or so rare that almost nobody has it"` with exactly
      `"- it is made up, looks weird, or is an odd spelling of a common name (like Jaxxon, Xzavier or Kaylee-Ann)"`;
    - in the origin line, change "or African name" to "African or Caribbean (like Jamaican) name".
  - Regenerate the Unique Names snapshot only.
  - Update the docs: "common and modern names: the US top 2,000 including the top 100"; the button also brings
    back names that pass now.

- [ ] **Step 3:** run the full `npm test`, `npx tsc --noEmit` and `npm run lint`, then commit
  `feat(us-names): common and modern names (top 100 allowed), the check brings back names that pass`.

---

### Task 2: Autopilot two-word posts

**Files:**
- `lib/autopilot/plan.ts`: `styleFor(day: string, slot: "morning" | "afternoon"): NameStyle`, plus `style` on
  `PlannedItem`
- `lib/autopilot/names-step.ts`, `lib/autopilot/wiring.ts`, `lib/autopilot/repo.ts`, `lib/autopilot/engine.ts`
- `components/autopilot/autopilot-panel.tsx` (and `lib/data/autopilot.ts` if the live list needs the style)
- tests: `tests/autopilot-plan.test.ts`, `tests/autopilot-names-step.test.ts`, `tests/autopilot-engine.test.ts`,
  `tests/autopilot-wiring.test.ts`, `tests/autopilot-panel*.test.tsx` (whichever exist; follow their patterns)

**Interfaces:**
- `styleFor(day, slot)`: `"single"` when `hashSeed(\`${day}|${slot}\`) % 4 === 0`, else `"two-word"`. Use the
  repo's existing `hashSeed` from `lib/planner/random` if it is client-safe; otherwise a small local FNV-1a.
- `planRun` items carry `style`.
- `pickNames(d, item, hint, deadline?)`:
  - `item` gains `style: NameStyle`;
  - the stock filter uses `n.style === item.style`;
  - `d.suggest` gets `style`;
  - `repo.addNames` rows carry `style`;
  - the `NamesOutcome` "ok" result gains `style`: the style actually used, after any fallback.
- Wiring `suggest`:
  - passes `style` to `suggestForLetter` and `suggestNames`, and to `filterNameSuggestions` and `keepUsNames`;
  - offers US choices only when `style === "single"`.
- Engine:
  - works out `style = styleFor(item.day, item.slot)` for the names step;
  - if the two-word outcome is a hold for too few names, calls `pickNames` again with `style: "single"` before
    holding;
  - creates the post with the outcome's style instead of `"single"` (engine.ts ~:391).
- Repo `addNames`: insert `style` from each row, no longer the fixed `"single"` (repo.ts ~:120).

- [ ] **Step 1 (tests first, see them fail):**
  - `styleFor`:
    - deterministic;
    - over 400 day/slot pairs, single is 20–30%;
    - the `planRun` items carry it.
  - Names step:
    - a two-word item uses only two-word stock;
    - suggestions are asked with style two-word;
    - new names are saved with style two-word.
  - Engine:
    - a two-word item that gets only 5 two-word names, but 9 single names on the fallback, creates a single post;
    - a two-word item with enough names creates a two-word post (the `createPostCore` input has style two-word).
  - Wiring: two-word style gets no choices, and is gated with `isUsTwoWord`.
  - The panel shows "Two-word" or "Single" per planned post.

- [ ] **Step 2: Implement** as in Interfaces.
  - The preview (`preparePlan`/RunPreview) and the live items list show the style. For the live list, work it out
    with `styleFor(item.day, item.slot)`.
  - The docs' Autopilot section says posts are mostly two-word names, single about 1 in 4, and single as a
    fallback.

- [ ] **Step 3:** run the full `npm test`, `npx tsc --noEmit` and `npm run lint`, then commit
  `feat(autopilot): two-word posts by default, single names on about 1 post in 4, single as a fallback`.
