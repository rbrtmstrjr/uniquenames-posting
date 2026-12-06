# Remove Reels from the web app and the worker (2026-12-06)

## Goal
The owner doesn't use Reels. Remove the Reels feature completely, data included, without breaking anything else:
Today and Posts, Autopilot, Facebook posting, Names, Themes, Orders and the shop, captions, front cards, the US-names
check, and the worker's card jobs.

Owner decisions (2026-12-06):
- Remove everything, including the database tables, settings, the 8 finished reels and their stored files.
- Only the Unique Names Supabase project exists. Name Nest has no live database, but its code and seed are still
  updated so they stay consistent.

Facts:
- The live database has 8 reels, all `ready`; the newest is from 2026-10-11. No reel work is queued or in progress.
- No Today, Posts, Autopilot, Facebook, Names, Themes or shop code imports reel code.
- The untracked `reels3d/` experiment is not part of the app and is not touched.
- Historical design notes (docs/superpowers/specs|plans about reels) are kept as history.

## What goes away
- **App:**
  - the `app/(app)/reels/**` routes, the Reels nav entry (the phone nav goes from 5 to 4 tabs) and the reel
    skeletons;
  - the Settings sections "Reels", "Theme" (the reel visual style) and "Narrator & music", with their form state,
    validation and save groups;
  - all of `components/reels/*`, `components/settings/narrator-music.tsx` and `components/settings/theme-grid.tsx`,
    plus `components/ui/shadcn/label.tsx` once it has no users;
  - all of `lib/reels/*`;
  - `lib/ai/reel-script.ts`, `lib/ai/reel-ideas.ts`, `lib/ai/reel-caption.ts` and `lib/ai/tts.ts`;
  - `lib/actions/{reels,reel-themes,voices,later}.ts` and `lib/data/{reels,reel-themes,voices}.ts`;
  - the reel-only parts of shared files: `lib/db/types.ts`, `lib/captions/{load,history,hashtags}.ts`,
    `lib/ai/provider.ts` (the "script" task and `AI_SCRIPT_MODEL`/`AI_SCRIPT_EFFORT`) and `lib/realtime/signed-urls.ts`
    (the "reels" bucket);
  - in both packs: `reels.ts`, `topics.ts`, `captions.reelSystem`, `shared.voices`, `seed.reel_voice_id`;
  - the `PackReels`, `reelSystem` and `voices` types.
- **Worker:**
  - delete `reels.py`, `reel_render.py`, `reel_frames.py`, `reel_audio.py`, `voice.py`, `music.py`, `timing.py`,
    `themes.py` and their tests;
  - remove the reel plumbing in `jobs.py`, `pages.py`, `main.py` and `fonts.py` (the reel fonts);
  - worker **2.11.0**;
  - the per-page `REELS_OUTPUT` and `PREVIEW_*` settings go.
- **Database (migration 025, safe to run twice):**
  - `claim_next_job` is redefined with the same `(bool, bool, bool)` signature to hand out cards and the Autopilot
    flag only;
  - then it drops:
    - `reel_next_step`, `claim_next_reel_step`, `claim_next_voice_sample`, `claim_next_theme_preview` and
      `requeue_stuck_reels`;
    - the settings columns `reel_max_images`, `reel_voice_path`, `reel_voice_id`, `reel_speed`, `reel_music`,
      `reel_music_volume`, `reel_theme_id` and `reel_labels`, with their checks and FKs;
    - the tables `reel_scenes`, `reels`, `reel_themes` and `reel_voices`, with their triggers, RLS policies, grants,
      indexes and realtime publication entries;
    - the storage policies for the `reels` bucket.
  - `schema.sql` gives a fresh project the same result.
- **Stored files:** the owner empties and deletes the `reels` storage bucket in the Supabase dashboard. Supabase
  doesn't allow deleting storage objects from SQL.
- **Docs:** the Reels sections in README.md, docs/SETUP.md, docs/PACKS.md, docs/SETUP-NAME-NEST.md, worker/README.md
  and pages/README.md; `.env.example`'s `AI_SCRIPT_*`; and the reel-only files in `docs/reference/`.

## Doing it without breaking anything
1. **The worker's Autopilot pinger.** The worker uses the one-request `claim_next_job` path, which also reads the
   Autopilot flag and feeds the 30-second knocks, only when its reel runner exists (`jobs.py ~:276`). That gate is
   removed: the worker always uses `claim_next_job`, and falls back to the old card-only claim on PGRST202 as
   today. A test proves the Autopilot flag still reaches the pinger.
2. **Migration order.** Redefine `claim_next_job` first. Then drop the functions (`reel_next_step` before `reels`),
   then the settings columns that reference reel tables, then the tables and the policies. Use `if exists`
   throughout.
3. **Mixed-version safety.**
   - The new app reads no reel columns, so it works before and after 025.
   - The old worker (2.10.0) works after 025: the new `claim_next_job` returns cards or none, and its reel side
     calls fail softly.
   - The new worker works before 025: no reel work is queued.
4. **Go-live order:** push the app, run 025, restart the worker, then delete the bucket.
5. **Never re-run** migrations 020 or 022 after 025. 020's guard would stop it, and 022 would bring back the old
   queue. The docs say so.

## Testing
- **Worker:** the suite is green without the reel modules. The runner always claims through `claim_next_job` and
  passes the Autopilot flag. VERSION is 2.11.0.
- **App:** the full vitest suite, tsc, lint and `next build` are all green. Nav has 4 phone tabs. Settings has no
  reel sections, and its save still saves the text, caption, front-card and closing-card settings. The pack
  snapshots change only where reel entries are removed.
- **SQL:**
  - migration 025 on PGlite on a database built from all migrations, run twice: the reel objects are gone,
    `claim_next_job` returns cards plus the autopilot flag, and a fresh `schema.sql` equals the migrated chain;
  - the schema-parity tests are updated to apply 025;
  - the reel-only migration tests are deleted;
  - the Name Nest seed SQL is regenerated without `reel_voice_id`.
- A final repo-wide search finds no remaining reel references in code (comments in history docs are fine).
