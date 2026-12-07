-- Unique Names posting: names per reel (Name Reels; the owner's choice 2026-12-07). Paste the whole file into the Supabase
-- SQL editor and run it. Safe to run more than once. Needs 026_name_reels.sql first. A fresh project gets all of this from
-- supabase/schema.sql already.
-- Adds settings.reel_name_count (Settings > Reels: 15 to 30 names per reel; null = Random, each new reel picks 15 to 30),
-- and lets a reel's slides go up to position 31 (the hook, up to 30 names and the closing slide; it was 20).
-- Nothing here changes the reels, slides or settings that already exist. The PC worker needs no restart for this file.

do $$ begin
  if to_regclass('public.name_reel_slides') is null or to_regclass('public.settings') is null then
    raise exception '027_reel_name_count.sql needs 026_name_reels.sql first';
  end if;
end $$;

-- ---------------------------------------------------------------- 1. names per reel (null = Random)
alter table public.settings add column if not exists reel_name_count int
  check (reel_name_count is null or reel_name_count between 15 and 30);

-- ---------------------------------------------------------------- 2. up to 30 names: slide positions 0 to 31
alter table public.name_reel_slides drop constraint if exists name_reel_slides_position_check;
alter table public.name_reel_slides add constraint name_reel_slides_position_check check (position between 0 and 31);
