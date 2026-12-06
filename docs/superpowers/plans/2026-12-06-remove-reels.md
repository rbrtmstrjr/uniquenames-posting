# Remove Reels: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Remove the Reels feature from the app, the worker and the database (data included) without breaking any
other feature.

**Architecture:** Removal in 5 tasks, each ending green:
1. worker (decouple Autopilot first);
2. packs and AI/caption libraries;
3. app UI, Settings, types and actions;
4. the database (migration 025, schema.sql, SQL tests, Name Nest seed);
5. docs.

The full inventory of every reel file, coupling and line is in the SDD workspace:
`.superpowers/sdd/2026-12-06-remove-reels/inventory.md`. Each task reads its own section.

**Tech Stack:** Next.js 16, Supabase (PostgREST, SQL, PGlite tests), vitest, a Python 3 worker (unittest).

**Spec:** `docs/superpowers/specs/2026-12-06-remove-reels-design.md` (approved; it governs). Branch:
`feature/remove-reels`.

## Global Constraints
- Nothing else may break: Today and Posts, Autopilot, Facebook, Names, Themes, Orders and the shop, captions, front
  cards, the US-names check, and worker card jobs.
- The worker must keep feeding the Autopilot pinger. It always uses the one-request `claim_next_job` path and falls
  back on PGRST202 as today. Worker VERSION becomes **2.11.0**.
- Migration **025** (`supabase/migrations/025_remove_reels.sql`) is safe to run twice and uses `if exists`. It
  redefines `claim_next_job(bool, bool, bool)` FIRST (cards and the autopilot flag only), then drops the reel
  functions, then the settings reel columns, then the tables. `schema.sql` must equal the migrated chain.
- Keep the old migration files as they are. Tests chain them by filename.
- Do not touch `reels3d/`, the root untracked `crayon-parenting-prompt.md` and `red-thread-parenting-prompt.md`, or
  the historical docs in `docs/superpowers/{specs,plans}`.
- The owner has unrelated uncommitted edits (`.gitignore`, `eslint.config.mjs`, `tsconfig.json`, untracked files):
  `git add` explicit paths only. Use `git rm` for deletions, by path.
- Commit messages end with a blank line and `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- vitest: `npx vitest run <files>`, `npm test`, `npx tsc --noEmit`, `npm run lint` (PowerShell; Bash also works on
  this PC). Worker: `python -m unittest discover` in `worker/`.
- AGENTS.md: never export plain helpers from a `"use server"` file.

---

### Task 1: Worker without reels, and Autopilot still pinged
- **Read:** the inventory's section 6 (Worker), plus the risk notes in section 11.1 and 11.3.
- **First, a failing test:** a Runner with no reel runner still claims through `claim_next_job` and passes its
  `autopilot` flag to the pinger (`autopilot.note`). Extend `test_one_claim.py` and `test_autopilot.py`.
- **Then:**
  - in `jobs.py`, remove the `self.reels` gate (~:276) so the claim path is always `claim_next_job`, with the
    PGRST202 fallback kept;
  - delete `_reel_tick`, `_reel_step`, `_claim_reel_step`, `_music_*`, `_sample*`, `_preview*`,
    `sweep_old_previews`, `prune_render_temps` (if reel-only), `REELS_RECHECK_SECONDS` and `PREVIEW_*`;
  - `_run_claimed` handles only `card`. Any other kind is logged and skipped, as today;
  - `pages.py`: no ReelRunner, `reels_dir`, `preview_cast`, `REELS_OUTPUT` or `PREVIEW_*`, and no sweep call;
  - `main.py`: no reel sweeps;
  - `fonts.py`: remove `REEL_FONT`, `POPPINS_BOLD` and `reel_caption_font` (Montserrat stays);
  - `git rm` the 8 reel modules and the 9 reel-only tests;
  - edit the mixed tests (`test_pages`, `test_photo_look`, `test_one_claim`, `test_request_budget`,
    `test_autopilot`, optionally `test_supa`) per the inventory;
  - `test_jobs` and the card tests must still claim cards. If the gate change makes `FakeSupa.rpc` return 0 for
    `claim_next_job`, teach the fakes to answer `claim_next_job` with the queued card, matching the real function;
  - set VERSION to 2.11.0 and update the version assertions in the tests;
  - `pages/example.env.example`: drop `REELS_OUTPUT` and `PREVIEW_*`.
- **Verify:** the whole worker suite is green, with no reel module imported anywhere (`grep -rn "import reels\|from reels\|reel_" worker/*.py`).
- **Commit:** `feat(worker): 2.11.0 without reels; always claims through claim_next_job (Autopilot keeps its signal)`.

### Task 2: Packs and AI/caption libraries without reels
- **Read:** the inventory's sections 3 (the lib rows for ai, captions and provider), 4 (packs) and 8 (tests).
- `git rm`:
  - `packs/unique-names/{reels,topics}.ts`, `packs/name-nest/{reels,topics}.ts`;
  - `lib/ai/{reel-script,reel-ideas,reel-caption,tts}.ts`;
  - `lib/reels/*`.

  Do this only if no file outside reel UI/actions imports them after Task 2's edits. Otherwise move the lib/reels
  deletion to Task 3.
- Edit:
  - `packs/types.ts`: drop `PackReels`, `NichePack.reels`, `PackCaptions.reelSystem`, `HouseVoice` and
    `PackShared.voices`, plus the reel imports;
  - both packs' `index.ts`, `captions.ts` (`reelSystem`), `shared.ts` (`voices`) and `packs/seed.ts`
    (`reel_voice_id`);
  - `lib/ai/provider.ts`: drop the "script" task, `AI_SCRIPT_MODEL` and `AI_SCRIPT_EFFORT`;
  - `lib/ai/claude.ts` comments;
  - optionally `lib/ai/gemini.ts` `thinkingLevel`, only if nothing else uses it;
  - `lib/captions/load.ts`: drop `loadReelHistory`, `ReelCaptionSource` and `makeReelCaption`;
  - `lib/captions/history.ts`: drop `ReelCaptionRow` and `reelHistory`;
  - `lib/captions/hashtags.ts`: drop `pickReelTags` and the null-gender branch, only if nothing else needs it.
- **Tests:**
  - delete the reel-only TS tests the inventory lists that cover these modules;
  - edit `pack-snapshots`, `name-nest-pack`, `packs`, `ai-routing`, `ai-provider`, `ai-json-schema`,
    `caption-hashtags` and `caption-actions`;
  - regenerate the pack snapshots. Only reel entries may disappear; post/caption entries are unchanged.
- At this point the reel UI files from Task 3 may still import deleted modules. If so, delete the reel routes,
  components, actions and data in THIS task instead, and leave Task 3 for Settings, nav, types and skeletons.
  The branch must be green (tsc and tests) at the end of every task.
- **Verify:** `npm test`, tsc and lint are all green.
- **Commit:** `refactor(reels): remove reel packs, scripts, TTS and reel captions`.

### Task 3: App UI, Settings, types and actions without reels
- **Read:** the inventory's sections 1, 2, the rest of 3, and the TS tests in 8.
- `git rm`:
  - `app/(app)/reels/**`, `components/reels/*`, `components/settings/{narrator-music,theme-grid}.tsx`;
  - `lib/actions/{reels,reel-themes,voices,later}.ts`, `lib/data/{reels,reel-themes,voices}.ts`;
  - `components/ui/shadcn/label.tsx` (if unused);
  - the reel-only tests.

  Skip anything Task 2 already removed.
- Edit:
  - `components/shell/nav.tsx`: no Reels; the phone grid has 4 columns, or put Autopilot on phone, whichever keeps
    `isPhoneActive` correct;
  - the skeletons;
  - `app/(app)/settings/page.tsx`: no `getVoices`/`getReelThemes`; remove `maxDuration` if it was only for voices;
  - `settings-form.tsx`: remove the reel panels, props and state. Text, caption, front-card, closing-card and shop
    settings keep working;
  - `lib/actions/settings.ts`: drop the reel save groups and their FK messages;
  - `lib/actions/validate.ts`: drop the reel fields and checks;
  - `lib/db/types.ts`: drop the reel types and the SettingsRow reel fields;
  - `lib/realtime/signed-urls.ts`: the bucket is `"cards"` only.
- **Tests:** `nav`, `skeletons`, `settings-form`, `validate` and others, per the inventory.
- **Verify:**
  - `npm test`, tsc and lint are green;
  - `npm run build` succeeds (this is a normal checkout, so the build runs);
  - `grep -rn -i "reel" app components lib packs` finds nothing except comments that should also go.
- **Commit:** `refactor(reels): remove the Reels page, Settings sections and reel types`.

### Task 4: Database: migration 025, schema.sql, SQL tests, Name Nest seed
- **Read:** the inventory's section 5 (Database) and the SQL tests in section 8.
- Write `supabase/migrations/025_remove_reels.sql`:
  - a header with the go-live order and "never re-run 020/022 after this";
  - `create or replace function public.claim_next_job(...)` with the same signature and grants. Its body is the
    current one (022/schema.sql) minus the reel, voice-sample and theme-preview branches, keeping the card claim,
    the optional `requeue_stuck_cards` and the `autopilot` flag;
  - then drop, all with `if exists`:
    - the functions `reel_next_step(public.reels, boolean, boolean)` (if the type exists), `claim_next_reel_step`,
      `claim_next_voice_sample`, `claim_next_theme_preview` and `requeue_stuck_reels`;
    - `settings` constraints and FKs, then the 8 columns;
    - remove the tables from the realtime publication (guard against "not in publication");
    - the tables `reel_scenes`, `reels`, `reel_themes` and `reel_voices` (cascade only where it is safe; prefer
      explicit drops of the policies and triggers first);
    - the storage policies `reels_read`, `reels_delete` and `reels_voice_refs_insert` on `storage.objects`.
  - Don't touch `storage.objects` rows or the bucket row.
- `supabase/schema.sql`: remove all reel objects and the reel columns, and update the header migration list and the
  `claim_next_job` body.
- **SQL tests:**
  - add `tests/sql/migration-025.test.ts`:
    - the live chain then 025, twice;
    - no reel tables, columns or functions remain;
    - `claim_next_job` returns a queued card, and `{kind:'none', autopilot:true}` while a run is active;
    - `freshDb()` equals the migrated chain (columns, constraints, indexes, functions);
  - update every schema-parity test to apply 025 at the end of its chain;
  - delete the reel-only migration tests (005, 006, 007, 008, 012, 014);
  - fix `migration-020` and `migration-022` where they assert reel branches of `claim_next_job` (they should test
    their own era; if they compare against `schema.sql`, apply 025).
- Regenerate `supabase/seed/name-nest.sql` without `reel_voice_id` (`tests/name-nest-seed.test.ts` checks it).
- **Verify:** all `tests/sql/*` and the full `npm test` are green.
- **Commit:** `feat(db): 025 removes reels (tables, settings, functions); claim_next_job hands out cards only`.

### Task 5: Docs
- **Read:** the inventory's section 9.
- Remove:
  - the reel sections from README.md, docs/SETUP.md, docs/PACKS.md, docs/SETUP-NAME-NEST.md, worker/README.md and
    pages/README.md;
  - `AI_SCRIPT_*` from `.env.example`;
  - `git rm` the reel-only `docs/reference/*` files (reel-knitted-doll-n8n.md, reel-pc-spike.md,
    reel-themes-motion-spike.md, reel-voices-music-spike.md, crayon-parenting-prompt.md,
    red-thread-parenting-prompt.md). Leave the untracked root copies alone.
- Add a short "Reels removed (2026-12-06)" note to docs/SETUP.md with the go-live order: push, run 025, restart the
  worker (2.11.0), then empty and delete the `reels` storage bucket in Supabase Storage. Also say: "never re-run 020
  or 022".
- README.md's `claim_next_job` description: cards and the autopilot flag.
- **Commit:** `docs: remove Reels; go-live steps for 025 and worker 2.11.0`.
