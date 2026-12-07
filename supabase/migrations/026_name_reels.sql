-- Unique Names posting: Name Reels (9:16 slideshow reels of baby names, made by the PC worker). Paste the whole file into
-- the Supabase SQL editor and run it. Safe to run more than once. Needs 025_remove_reels.sql first (and every migration
-- before it). A fresh project gets all of this from supabase/schema.sql already.
-- Adds: the reel tables name_reels + name_reel_slides, names.name_reel_id (the reel's name list; a reel never changes
-- names.status), the ElevenLabs voice settings (the voice, its sample, and why a sample failed), the storage bucket
-- 'name-reels', claim_next_name_reel_step(), requeue_stuck_name_reels(), and a new claim_next_job that hands out cards
-- first, then reel steps.
-- Nothing here touches the names, posts, cards or settings data that already exist.
-- Go-live order (docs/SETUP.md, "Name Reels"): stop the PC worker (Task Scheduler: End), run this file, then start the
-- worker again (Task Scheduler: Run; worker.log says 2.12.0). Re-running 025 after this file puts the card-only
-- claim_next_job back (the tables stay); run this file again to restore the reel branch.
--
-- The worker's save contract (every write goes through PostgREST with the service-role key):
--   * a slide is written with id=eq.X&version=eq.V (V = the version the step was claimed with);
--   * a reel is written with id=eq.X&version=eq.V;
--   * every successful step resets attempts = 0 and claimed_at = null on the reel (a failed step only sets error);
--   * zero rows matched means the owner changed the reel meanwhile (stale): the uploads are dropped.

do $$ begin
  if to_regprocedure('public.claim_next_job(boolean, boolean, boolean)') is null or to_regclass('public.reels') is not null
     or to_regclass('public.cards') is null or to_regclass('public.themes') is null or to_regclass('public.names') is null then
    raise exception '026_name_reels.sql needs 025_remove_reels.sql first';
  end if;
end $$;

-- ---------------------------------------------------------------- 1. the reel tables
create table if not exists public.name_reels (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  gender text not null check (gender in ('boy','girl')),
  style text not null check (style in ('single','two-word')),
  letter text check (letter is null or letter ~ '^[A-Z]$'),
  name_theme text check (name_theme is null or char_length(name_theme) between 1 and 80),
  title text not null check (char_length(title) between 1 and 120),          -- the hook title (shown and spoken)
  follow_line text not null check (char_length(follow_line) between 1 and 120),
  theme_id uuid references public.themes (id) on delete set null,           -- the photoshoot theme
  subject_age text,
  voice_id text,                                                             -- the ElevenLabs voice the lines are made with
  status text not null default 'making' check (status in ('making','ready','attention')),
  version int not null default 1,
  claimed_at timestamptz, attempts int not null default 0, error text check (error is null or char_length(error) <= 300),
  music_path text, music_seed bigint not null default (floor(random() * 2147483647))::bigint,
  video_path text, video_seconds numeric(6,2), pc_path text,
  caption text, caption_style text, hashtag_set text,
  fb_video_id text, fb_permalink text,
  fb_state text check (fb_state is null or fb_state in ('publishing','published','scheduled','failed','unsure')),
  fb_scheduled_for timestamptz, fb_attempt_at timestamptz, fb_error text check (fb_error is null or char_length(fb_error) <= 500),
  files_removed_at timestamptz                                               -- the storage copy was cleaned up (PC copy stays)
);
create table if not exists public.name_reel_slides (
  id uuid primary key default gen_random_uuid(),
  reel_id uuid not null references public.name_reels (id) on delete cascade,
  position int not null check (position between 0 and 20),
  kind text not null check (kind in ('hook','name','closing')),
  name_id uuid references public.names (id) on delete set null,
  name text, meaning text,                       -- shown on screen (name slides)
  say_as text check (say_as is null or char_length(say_as) between 1 and 60),
  spoken text not null check (char_length(spoken) between 1 and 200),
  prompt text not null, seed bigint not null, shot text,
  version int not null default 1,
  photo_path text, voice_path text, voice_seconds numeric(6,2), voice_key text,
  updated_at timestamptz not null default now(),
  unique (reel_id, position)
);
alter table public.names add column if not exists name_reel_id uuid references public.name_reels (id) on delete set null;
create index if not exists names_name_reel_id on public.names (name_reel_id);

-- ---------------------------------------------------------------- 2. the voice settings
alter table public.settings add column if not exists elevenlabs_voice_id text check (elevenlabs_voice_id is null or elevenlabs_voice_id ~ '^[A-Za-z0-9]{10,40}$');
alter table public.settings add column if not exists voice_sample_path text;
alter table public.settings add column if not exists voice_sample_voice_id text;
alter table public.settings add column if not exists voice_sample_claimed_at timestamptz;
-- why the PC could not make the sample for voice_sample_voice_id (shown on Settings > Reels with Try again); null = no error
alter table public.settings add column if not exists voice_sample_error text check (voice_sample_error is null or char_length(voice_sample_error) <= 300);

-- ---------------------------------------------------------------- 3. updated_at
do $$ declare t text; begin
  foreach t in array array['name_reels', 'name_reel_slides'] loop
    execute format('drop trigger if exists touch on public.%I', t);
    execute format('create trigger touch before update on public.%I for each row execute function public.touch_updated_at()', t);
  end loop;
end $$;

-- ---------------------------------------------------------------- 4. the worker's reel claim
-- One step per call (the worker asks only when no card is waiting). Answers null, or
--   {"step": "sample", "voice_id": ...}                       the owner's voice sample is due
--   {"step": "voice"|"photo"|"music"|"render", "reel": <the reel row>, "slides": [<slide rows>]}
-- Slides: voice = the slides without a voice line (by position); photo = the lowest-position slide without a photo;
-- music = none; render = all slides by position. A reel's next step is voice, then photo, then music, then render; a
-- reel with nothing left is marked 'ready'. photo and music need ComfyUI (p_comfy_ok): such a reel waits (and the next
-- reel is looked at) while ComfyUI is closed. A claim sets claimed_at and attempts + 1; requeue_stuck_name_reels()
-- frees a claim that went quiet. A sample the PC could not make is saved with its voice and voice_sample_error (no path),
-- so it is not handed out again until the owner presses Try again or saves another voice (both clear the mark).
create or replace function public.claim_next_name_reel_step(p_comfy_ok boolean) returns jsonb language plpgsql as $$
declare
  r public.name_reels; v_voice text; v_step text; v_slides jsonb;
  v_comfy boolean := coalesce(p_comfy_ok, false);
begin
  -- 1. the voice sample: the chosen voice differs from the one the sample was made with (one claim per 5 minutes)
  update public.settings set voice_sample_claimed_at = now()
  where id = 1 and elevenlabs_voice_id is not null and voice_sample_voice_id is distinct from elevenlabs_voice_id
    and (voice_sample_claimed_at is null or voice_sample_claimed_at < now() - interval '5 minutes')
  returning elevenlabs_voice_id into v_voice;
  if v_voice is not null then return jsonb_build_object('step', 'sample', 'voice_id', v_voice); end if;

  -- 2. the reels, oldest first
  for r in
    select * from public.name_reels where status = 'making' and claimed_at is null
    order by created_at, id for update skip locked
  loop
    if exists (select 1 from public.name_reel_slides where reel_id = r.id and voice_path is null) then v_step := 'voice';
    elsif exists (select 1 from public.name_reel_slides where reel_id = r.id and photo_path is null) then v_step := 'photo';
    elsif r.music_path is null then v_step := 'music';
    elsif r.video_path is null then v_step := 'render';
    else
      update public.name_reels set status = 'ready' where id = r.id;
      continue;
    end if;
    if v_step in ('photo', 'music') and not v_comfy then continue; end if;

    update public.name_reels set claimed_at = now(), attempts = attempts + 1 where id = r.id returning * into r;
    v_slides := case v_step
      when 'voice' then (select coalesce(jsonb_agg(to_jsonb(s) order by s.position), '[]'::jsonb) from public.name_reel_slides s where s.reel_id = r.id and s.voice_path is null)
      when 'photo' then (select coalesce(jsonb_agg(to_jsonb(s)), '[]'::jsonb) from (select * from public.name_reel_slides where reel_id = r.id and photo_path is null order by position limit 1) s)
      when 'render' then (select coalesce(jsonb_agg(to_jsonb(s) order by s.position), '[]'::jsonb) from public.name_reel_slides s where s.reel_id = r.id)
      else '[]'::jsonb end;
    return jsonb_build_object('step', v_step, 'reel', to_jsonb(r), 'slides', v_slides);
  end loop;
  return null;
end $$;

-- A reel claimed more than 10 minutes ago and never saved is freed. After 3 claims it needs the owner (status
-- 'attention'; the error is kept when the worker already wrote one). Answers how many reels it freed.
create or replace function public.requeue_stuck_name_reels() returns int language plpgsql as $$
declare v_n int;
begin
  with stuck as (
    select id, status, attempts from public.name_reels
    where claimed_at < now() - interval '10 minutes'
    for update skip locked
  )
  update public.name_reels r set
    claimed_at = null,
    status = case when s.status = 'making' and s.attempts >= 3 then 'attention' else r.status end,
    error = case when s.status = 'making' and s.attempts >= 3 then coalesce(r.error, 'Gave up after 3 tries. Press Try again.') else r.error end
  from stuck s where r.id = s.id;
  get diagnostics v_n = row_count;
  return v_n;
end $$;

-- ---------------------------------------------------------------- 5. claim_next_job: cards first, then reels
-- Same signature and grants as 025 (worker calls it with all three arguments by name; p_music is unused).
--   1. p_requeue (the worker asks once a minute, not every poll): requeue_stuck_cards() and requeue_stuck_name_reels()
--   2. a card: claim_next_card(p_restamp_only = ComfyUI closed): restamps first, then the oldest queued card
--   3. a reel step: claim_next_name_reel_step(ComfyUI open)
-- Answers {kind: 'card', job: claim_next_card's answer, autopilot} or {kind: 'reel', job: claim_next_name_reel_step's
-- answer, autopilot}; with nothing to do, {kind: 'none', autopilot: true} while an Autopilot run is running or waiting
-- (so the worker knows to knock on the website), else null.
create or replace function public.claim_next_job(p_comfy_ok boolean, p_music boolean, p_requeue boolean)
returns jsonb language plpgsql as $$
declare v_job jsonb; v_reel jsonb; v_comfy boolean := coalesce(p_comfy_ok, false);
  v_ap boolean := exists (select 1 from public.autopilot_runs where status in ('running', 'waiting'));
begin
  if coalesce(p_requeue, false) then perform public.requeue_stuck_cards(); perform public.requeue_stuck_name_reels(); end if;
  v_job := public.claim_next_card(not v_comfy);
  if v_job is not null then return jsonb_build_object('kind', 'card', 'job', v_job, 'autopilot', v_ap); end if;
  v_reel := public.claim_next_name_reel_step(v_comfy);
  if v_reel is not null then return jsonb_build_object('kind', 'reel', 'job', v_reel, 'autopilot', v_ap); end if;
  if v_ap then return jsonb_build_object('kind', 'none', 'autopilot', true); end if;
  return null;
end $$;

-- @supabase-only begin
-- ---------------------------------------------------------------- security
alter table public.name_reels enable row level security;
alter table public.name_reel_slides enable row level security;
do $$ declare t text; begin
  foreach t in array array['name_reels', 'name_reel_slides'] loop
    execute format('drop policy if exists owner_all on public.%I', t);
    execute format('create policy owner_all on public.%I for all to authenticated using (true) with check (true)', t);
  end loop;
end $$;
grant select, insert, update, delete on public.name_reels, public.name_reel_slides to authenticated, service_role;
revoke all on public.name_reels, public.name_reel_slides from anon;

-- The worker uses the service-role key; nobody else may claim jobs.
revoke execute on function public.claim_next_name_reel_step(boolean) from public, anon, authenticated;
revoke execute on function public.requeue_stuck_name_reels() from public, anon, authenticated;
grant execute on function public.claim_next_name_reel_step(boolean) to service_role;
grant execute on function public.requeue_stuck_name_reels() to service_role;
revoke execute on function public.claim_next_job(boolean, boolean, boolean) from public, anon, authenticated;
grant execute on function public.claim_next_job(boolean, boolean, boolean) to service_role;

-- ---------------------------------------------------------------- storage (the reel's photos, voice lines, music and video)
insert into storage.buckets (id, name, public) values ('name-reels', 'name-reels', false) on conflict (id) do nothing;
drop policy if exists name_reels_read on storage.objects;
create policy name_reels_read on storage.objects for select to authenticated using (bucket_id = 'name-reels');
drop policy if exists name_reels_delete on storage.objects;
create policy name_reels_delete on storage.objects for delete to authenticated using (bucket_id = 'name-reels');

-- ---------------------------------------------------------------- realtime
alter table public.name_reels replica identity full;
alter table public.name_reel_slides replica identity full;
do $$ declare t text; begin
  foreach t in array array['name_reels', 'name_reel_slides'] loop
    begin execute format('alter publication supabase_realtime add table public.%I', t);
    exception when duplicate_object then null; end;
  end loop;
end $$;
-- @supabase-only end
