-- Unique Names posting: Reels removed (spec docs/superpowers/specs/2026-12-06-remove-reels-design.md). Paste the whole
-- file into the Supabase SQL editor and run it. Safe to run more than once. Needs 022_autopilot.sql first (run any later
-- ones too). A fresh project gets all of this from supabase/schema.sql already.
-- It DELETES every reel for good: the reels and their scenes, the narrator voices, the reel styles and the reel settings
-- (Reels, Theme, Narrator & music). Posts, cards, names, themes, Autopilot, Facebook and the shop keep all their data.
-- Go-live order:
--   1. push the app (it reads no reel table or column any more);
--   2. STOP the PC worker (Task Scheduler > "Unique Names card worker" > End) BEFORE running this file, so the old
--      worker's reel queries cannot clash with this file's locks;
--   3. run this file;
--   4. start the worker again (Run): it must be 2.11.0 (worker/worker.log says so);
--   5. in Supabase > Storage, empty and delete the 'reels' bucket. Supabase does not allow deleting stored files from
--      SQL, so this file leaves the bucket and its files alone.
-- NEVER re-run 020_one_claim.sql or 022_autopilot.sql after this file. 020 stops with an error (the reel functions it
-- checks for are gone); 022 silently brings back the old claim_next_job, which calls them, so every idle poll of the
-- worker fails. If that happens, run this file again: it puts the right claim_next_job back.
-- Do not re-run 005 to 014 after this file either: 005-008, 012 and 014 would quietly bring back reel tables or columns
-- (harmless, but unwanted), and 009 fails and changes nothing.

do $$ begin
  if to_regclass('public.autopilot_runs') is null or to_regprocedure('public.claim_next_card(boolean)') is null
     or to_regprocedure('public.requeue_stuck_cards()') is null then
    raise exception '025_remove_reels.sql needs 022_autopilot.sql first';
  end if;
end $$;

-- ---------------------------------------------------------------- 1. claim_next_job: cards and the Autopilot flag only
-- First, so the worker's poll never calls a reel function that is gone. Same signature as 020/022 (worker 2.11.0 calls
-- it with all three arguments by name); p_music is no longer used. Grants are kept (create or replace).
--   1. p_requeue (the worker asks once a minute, not every poll): requeue_stuck_cards()
--   2. a card: claim_next_card(p_restamp_only = ComfyUI closed): restamps first, then the oldest queued card
-- Answers {kind: 'card', job: claim_next_card's answer, autopilot}; with no card, {kind: 'none', autopilot: true} while
-- an Autopilot run is running or waiting (so the worker knows to knock on the website), else null.
create or replace function public.claim_next_job(p_comfy_ok boolean, p_music boolean, p_requeue boolean)
returns jsonb language plpgsql as $$
declare v_job jsonb; v_comfy boolean := coalesce(p_comfy_ok, false);
  v_ap boolean := exists (select 1 from public.autopilot_runs where status in ('running', 'waiting'));
begin
  if coalesce(p_requeue, false) then perform public.requeue_stuck_cards(); end if;
  v_job := public.claim_next_card(not v_comfy);
  if v_job is not null then return jsonb_build_object('kind', 'card', 'job', v_job, 'autopilot', v_ap); end if;
  if v_ap then return jsonb_build_object('kind', 'none', 'autopilot', true); end if;
  return null;
end $$;

-- @supabase-only begin
-- The worker uses the service-role key; nobody else may claim jobs.
revoke execute on function public.claim_next_job(boolean, boolean, boolean) from public, anon, authenticated;
grant execute on function public.claim_next_job(boolean, boolean, boolean) to service_role;
-- @supabase-only end

-- ---------------------------------------------------------------- 2. the reel functions
-- reel_next_step(public.reels, boolean, boolean), claim_next_reel_step(boolean, boolean), claim_next_voice_sample(),
-- claim_next_theme_preview() and requeue_stuck_reels(), under any signature an older draft may have left. Before the
-- tables: reel_next_step takes a reels row, so it depends on the reels table.
do $$ declare f regprocedure; begin
  for f in
    select p.oid::regprocedure from pg_proc p
    where p.pronamespace = 'public'::regnamespace
      and p.proname in ('reel_next_step', 'claim_next_reel_step', 'claim_next_voice_sample', 'claim_next_theme_preview', 'requeue_stuck_reels')
  loop
    execute format('drop function if exists %s', f);
  end loop;
end $$;

-- ---------------------------------------------------------------- 3. the reel settings
-- Their checks and the foreign keys to reel_voices and reel_themes first, then the 8 columns.
alter table public.settings
  drop constraint if exists settings_reel_voice_id_fkey,
  drop constraint if exists settings_reel_theme_id_fkey,
  drop constraint if exists settings_reel_max_images_check,
  drop constraint if exists settings_reel_speed_check,
  drop constraint if exists settings_reel_music_volume_check;
alter table public.settings
  drop column if exists reel_max_images,
  drop column if exists reel_voice_path,
  drop column if exists reel_voice_id,
  drop column if exists reel_speed,
  drop column if exists reel_music,
  drop column if exists reel_music_volume,
  drop column if exists reel_theme_id,
  drop column if exists reel_labels;

-- ---------------------------------------------------------------- 4. the reel tables
-- @supabase-only begin
-- Out of the realtime publication (only the tables still in it), and their owner_all policies.
do $$ declare t text; begin
  foreach t in array array['reel_scenes', 'reels', 'reel_themes', 'reel_voices'] loop
    if exists (select 1 from pg_publication_rel r join pg_publication p on p.oid = r.prpubid
               where p.pubname = 'supabase_realtime' and r.prrelid = to_regclass(format('public.%I', t))) then
      begin
        execute format('alter publication supabase_realtime drop table public.%I', t);
      exception when insufficient_privilege then
        raise notice 'kept % in supabase_realtime (no right to change it); dropping the table below takes it out', t;
      end;
    end if;
    if to_regclass(format('public.%I', t)) is not null then
      execute format('drop policy if exists owner_all on public.%I', t);
    end if;
  end loop;
end $$;
-- @supabase-only end

-- Their touch triggers, then the tables (with their indexes, checks, grants and replica identity). No cascade: nothing
-- outside the four tables refers to them any more, and anything unexpected stops the file instead of being dropped.
do $$ declare t text; begin
  foreach t in array array['reel_scenes', 'reels', 'reel_themes', 'reel_voices'] loop
    if to_regclass(format('public.%I', t)) is not null then
      execute format('drop trigger if exists touch on public.%I', t);
    end if;
  end loop;
end $$;
drop table if exists public.reel_scenes;
drop table if exists public.reels;
drop table if exists public.reel_themes;
drop table if exists public.reel_voices;

-- ---------------------------------------------------------------- 5. the reels storage policies
-- @supabase-only begin
-- Only the policies: the 'reels' bucket row and its files stay until the owner deletes the bucket in Supabase > Storage.
do $$ begin
  if to_regclass('storage.objects') is not null then
    begin
      drop policy if exists reels_read on storage.objects;
      drop policy if exists reels_delete on storage.objects;
      drop policy if exists reels_voice_refs_insert on storage.objects;
    exception when insufficient_privilege then
      raise notice 'kept the reels storage policies (no right to change storage.objects): delete them in Supabase > Storage > Policies';
    end;
  end if;
end $$;
-- @supabase-only end
