-- Unique Names posting: database. Paste the whole file into the Supabase SQL editor and run it once.
-- A project created before v2 runs supabase/migrations/002_v2.sql, 003_post_fonts.sql, 004_subject_age.sql, 005_reels.sql, 006_reel_voices.sql, 007_reel_themes.sql, 008_reel_playbook.sql, 009_captions.sql, 010_cta_card.sql, 011_az_series.sql, 012_two_styles.sql, 013_letter_posts.sql, 014_reel_formats.sql, 015_name_nest.sql, 016_swap_card_name.sql, 017_initials_posts.sql, 018_names_pdf.sql, 019_shop.sql, 020_one_claim.sql, 021_facebook_posting.sql, 022_autopilot.sql, 023_front_card.sql, 024_us_names_shop.sql, 025_remove_reels.sql, 026_name_reels.sql then 027_reel_name_count.sql instead (this file already includes them).
-- Status 'pending' = an AI-suggested name/theme waiting for approval; nothing here ever plans it (only 'available').

-- ---------------------------------------------------------------- tables
create table if not exists public.settings (
  id int primary key default 1 check (id = 1),
  caption_template text not null default 'Here are some beautiful names you can give to your baby {gender}. 🥰',
  hashtags text not null default '#parenting #uniquenames #fypシ #highlights #follower',
  handle text not null default '@unique_names',
  min_images int not null default 9 check (min_images between 1 and 30),
  max_images int not null default 13 check (max_images between 1 and 30),
  width int not null default 1080 check (width between 512 and 2048),
  height int not null default 1080 check (height between 512 and 2048),
  sound_on boolean not null default true,
  -- card text (v2): font ids from the app's font catalog (checked in app code), sizes in px on a 1080 px card
  title_font text not null default 'poppins' check (btrim(title_font) <> ''),
  meaning_font text not null default 'poppins' check (btrim(meaning_font) <> ''),
  mark_font text not null default 'poppins' check (btrim(mark_font) <> ''),
  title_size int not null default 95 check (title_size between 40 and 180),
  meaning_size int not null default 37 check (meaning_size between 16 and 90),
  mark_size int not null default 21 check (mark_size between 12 and 48),
  text_position text not null default 'auto' check (text_position in (
    'auto', 'top-left', 'top-center', 'top-right', 'middle-left', 'middle-center', 'middle-right',
    'bottom-left', 'bottom-center', 'bottom-right')),
  caption_ai boolean not null default true,
  -- captions (009): the hashtags on every post + the pool one tag per post is rotated from (`hashtags` is kept for older app versions)
  hashtags_always text not null default '#uniquenames',
  hashtag_pool text not null default
    '#babynames #babygirlnames #babyboynames #uniquebabynames #namemeaning #momlife #newmom #pregnancy #momtobe #babynameideas',
  -- closing card (010): on/off and its messages, one per line ("/" = a line break, {gender} = boy / girl); rotated per post
  cta_enabled boolean not null default true,
  cta_messages text not null default
    E'Follow for more / baby name ideas.\nFollow us for a new / name list every day.\nStill searching? Follow for / more unique names.\nSave this post and follow / for more name ideas.\nMore {gender} names tomorrow. / Follow so you don''t miss them.\nFound a favorite? / Follow for more like it.\nFollow for a fresh list / of unique {gender} names.\nNew names every day. / Follow along!',
  -- front card (023): the first picture of every new post (a photo + the post's title), on/off
  cover_enabled boolean not null default true,
  -- Name Nest (015): how the PC stamps a card ('classic' = Unique Names; 'name-nest' = brand colours + the US rank / origin line)
  card_layout text not null default 'classic' constraint settings_card_layout_check check (card_layout in ('classic', 'name-nest')),
  -- the names PDF shop (019): the owner's on/off switch for /shop (Orders page); off until go-live
  shop_enabled boolean not null default false,
  -- Autopilot (022): the owner's name themes, one per line ("Title" or "Title (hint for the AI)"); after Z the flow goes through them, then back to A
  autopilot_name_themes text not null default
    E'Unique and modern\nBiblical\nSoft and cool\nShort and sweet\nClassic and timeless\nNature-inspired\nRoyal and elegant\nStrong and brave\nHeavenly (stars, sky, light)',
  constraint settings_autopilot_name_themes_len check (char_length(autopilot_name_themes) <= 2000),
  -- Name Reels (026): the ElevenLabs voice the reel lines are spoken with, and the voice sample the PC made for it
  elevenlabs_voice_id text check (elevenlabs_voice_id is null or elevenlabs_voice_id ~ '^[A-Za-z0-9]{10,40}$'),
  voice_sample_path text,
  voice_sample_voice_id text,
  voice_sample_claimed_at timestamptz,
  voice_sample_error text check (voice_sample_error is null or char_length(voice_sample_error) <= 300),  -- why the PC could not make it
  -- Name Reels (027): names per reel, 15 to 30; null = Random (each new reel picks 15 to 30)
  reel_name_count int check (reel_name_count is null or reel_name_count between 15 and 30),
  updated_at timestamptz not null default now(),
  check (min_images <= max_images)
);
insert into public.settings (id) values (1) on conflict do nothing;

create table if not exists public.worker_status (
  id int primary key default 1 check (id = 1),
  last_seen timestamptz,
  comfyui_ok boolean not null default false,
  gpu text,
  current_card_id uuid,
  worker_version text,
  message text,
  updated_at timestamptz not null default now()
);
insert into public.worker_status (id) values (1) on conflict do nothing;

create table if not exists public.themes (
  id uuid primary key default gen_random_uuid(),
  title text not null unique,
  gender text not null check (gender in ('boy', 'girl')),
  backdrop text not null, outfit text not null, props text not null, lighting text not null, palette text not null,
  status text not null default 'available' check (status in ('available', 'used', 'archived', 'pending')),
  sort_order int not null default 0,
  used_on date,
  preview_card_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.posts (
  id uuid primary key default gen_random_uuid(),
  request_id uuid unique,
  post_date date not null,
  gender text not null check (gender in ('boy', 'girl')),
  style text not null check (style in ('two-word', 'single')),
  theme_id uuid not null references public.themes (id),
  caption text not null default '',
  status text not null default 'generating' check (status in ('generating', 'ready', 'posted')),
  posted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- fonts chosen for this post on Today (003); null = use the fonts in settings
  title_font text,
  meaning_font text,
  mark_font text,
  -- the child's age chosen on Today (004): 'random' or 'newborn'/'1'..'7'; null = a post made before ages existed
  subject_age text check (subject_age in ('random', 'newborn', '1', '2', '3', '4', '5', '6', '7')),
  -- captions (009): the caption style used and the hashtag set (the next post differs from both)
  caption_style text,
  hashtag_set text,
  -- A–Z series (011): 'az' + the series id (shared by both parts) + the part (1 = A–M, 2 = N–Z); all null on an ordinary post
  series text,
  series_id uuid,
  series_part int,
  constraint posts_series_check check (
    (series is null and series_id is null and series_part is null)
    or (series = 'az' and series_id is not null and series_part between 1 and 2)),
  -- a post by letter (013): the capital letter every name starts with; null on any other post
  letter text,
  constraint posts_letter_check check (letter is null or letter ~ '^[A-Z]$'),
  -- a post by initials (017): the two capitals of its two-word names ('AR' = first name A, middle name R); null otherwise
  initials text,
  constraint posts_initials_check check (initials is null or initials ~ '^[A-Z]{2}$'),
  -- Post now / Schedule to Facebook (021): the Facebook post, its link, and fb_state, the guard against posting twice
  -- ('publishing' is set by one conditional update before the app talks to Facebook; see the migration for the states)
  fb_post_id text,
  fb_permalink text,
  fb_state text,
  fb_scheduled_for timestamptz,
  fb_attempt_at timestamptz,
  fb_error text,
  -- Autopilot (022): a name-theme post's title ("Biblical"); null on any other post
  name_theme text,
  constraint posts_fb_state_check check (fb_state is null or fb_state in ('publishing', 'published', 'scheduled', 'failed', 'unsure')),
  constraint posts_fb_error_len check (fb_error is null or char_length(fb_error) <= 500),
  constraint posts_name_theme_len check (name_theme is null or char_length(name_theme) between 1 and 60)
);
create index if not exists posts_series on public.posts (series_id) where series_id is not null;

create table if not exists public.names (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 40),
  meaning text not null check (char_length(meaning) between 1 and 80),
  gender text not null check (gender in ('boy', 'girl')),
  style text not null check (style in ('two-word', 'single')),
  status text not null default 'available' check (status in ('available', 'reserved', 'used', 'skip', 'pending')),
  post_id uuid references public.posts (id) on delete set null,
  position int,
  -- Name Nest (015): the origin, and the rank for its gender + the year in the US SSA baby-name data (null = not known)
  origin text constraint names_origin_len check (origin is null or char_length(origin) between 1 and 40),
  us_rank int constraint names_us_rank_check check (us_rank is null or us_rank between 1 and 100000),
  us_year int constraint names_us_year_check check (us_year is null or us_year between 1880 and 2100),
  -- the names PDF (018): the meaning group the name is listed under ('nature' = Nature & Flowers, …); null = not sorted yet
  meaning_category text constraint names_meaning_category_check check (meaning_category is null or meaning_category in
    ('nature', 'light', 'water', 'strength', 'faith', 'love', 'wisdom', 'royal', 'peace', 'gems', 'earth', 'more')),
  autopilot_note text constraint names_autopilot_note_len check (autopilot_note is null or char_length(autopilot_note) <= 200),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists names_lower_name on public.names (lower(name));

-- the names PDF (018): one row per PDF made for a buyer; the password is kept so the owner can send it again (owner only)
create table if not exists public.exports (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  buyer text not null constraint exports_buyer_len check (char_length(buyer) between 1 and 120),
  gender text not null constraint exports_gender_check check (gender in ('girl', 'boy', 'both')),
  name_count int not null constraint exports_name_count_check check (name_count >= 0),
  password text not null constraint exports_password_len check (char_length(password) between 8 and 64),
  file_name text not null constraint exports_file_name_len check (char_length(file_name) between 1 and 200),
  pack text not null constraint exports_pack_len check (char_length(pack) between 1 and 40)
);
create index if not exists exports_created on public.exports (created_at desc);

-- the names PDF shop (019): one row per order from /shop (owner only); the public pages use the shop functions below
create table if not exists public.shop_orders (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  token text not null constraint shop_orders_token_check check (token ~ '^[0-9a-f]{96}$'),
  pack text not null constraint shop_orders_pack_len check (char_length(pack) between 1 and 40),
  product text not null constraint shop_orders_product_check check (product in ('girl', 'boy', 'both')),
  amount int not null constraint shop_orders_amount_check check (amount between 100 and 10000000),
  currency text not null default 'PHP' constraint shop_orders_currency_check check (currency ~ '^[A-Z]{3}$'),
  buyer_name text not null constraint shop_orders_buyer_len check (char_length(buyer_name) between 2 and 80),
  email text not null constraint shop_orders_email_check check (char_length(email) between 6 and 254 and email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  fb_name text constraint shop_orders_fb_len check (fb_name is null or char_length(fb_name) between 1 and 80),
  ip_hash text constraint shop_orders_ip_hash_check check (ip_hash is null or ip_hash ~ '^[0-9a-f]{32,64}$'),
  status text not null default 'pending' constraint shop_orders_status_check check (status in ('pending', 'paid', 'failed', 'expired')),
  checkout_id text constraint shop_orders_checkout_len check (checkout_id is null or char_length(checkout_id) between 1 and 100),
  payment_id text constraint shop_orders_payment_len check (payment_id is null or char_length(payment_id) between 1 and 100),
  paid_amount int,
  paid_at timestamptz,
  password text constraint shop_orders_password_len check (password is null or char_length(password) between 8 and 64),
  downloads int not null default 0 constraint shop_orders_downloads_check check (downloads between 0 and 1000),
  last_download_at timestamptz,
  -- the server's own payment check with PayMongo (thanks page): at most one every 10 s, 60 per order
  checks int not null default 0 constraint shop_orders_checks_check check (checks between 0 and 1000),
  last_checked_at timestamptz,
  emailed_at timestamptz,
  email_error text constraint shop_orders_email_error_len check (email_error is null or char_length(email_error) <= 300),
  constraint shop_orders_paid_check check (status <> 'paid' or (paid_at is not null and password is not null and payment_id is not null))
);
create unique index if not exists shop_orders_token on public.shop_orders (token);
create unique index if not exists shop_orders_payment on public.shop_orders (payment_id) where payment_id is not null;
create index if not exists shop_orders_created on public.shop_orders (created_at desc);
create index if not exists shop_orders_email_recent on public.shop_orders (email, created_at desc);
create index if not exists shop_orders_ip_recent on public.shop_orders (ip_hash, created_at desc) where ip_hash is not null;

-- the hash of the server's shop key (019): nobody reads it, only the shop functions compare against it
create table if not exists public.shop_secrets (
  id int primary key default 1 constraint shop_secrets_one check (id = 1),
  key_hash bytea not null constraint shop_secrets_hash_len check (octet_length(key_hash) = 32),
  updated_at timestamptz not null default now()
);

create table if not exists public.cards (
  id uuid primary key default gen_random_uuid(),
  post_id uuid references public.posts (id) on delete cascade,
  theme_id uuid not null references public.themes (id) on delete cascade,
  -- 'cta' (010) = the closing "follow" card of a post: name = the message ("/" = a line break), meaning = ''
  -- 'cover' (023) = the front card, the post's first picture: name = the title's main line, meaning = its second line or ''
  kind text not null default 'post' constraint cards_kind_check check (kind in ('post', 'preview', 'cta', 'cover')),
  position int not null default 1,
  name_id uuid references public.names (id) on delete set null,
  name text not null, meaning text not null, shot text not null, prompt text not null,
  seed bigint not null,
  status text not null default 'queued' check (status in ('queued', 'generating', 'restamp', 'done', 'failed')),
  error text,
  photo_path text, card_path text,
  version int not null default 1,
  selected boolean not null default true,
  order_index int not null default 0,
  queued_at timestamptz not null default now(),
  claimed_at timestamptz, started_at timestamptz, finished_at timestamptz,
  attempts int not null default 0,
  -- Autopilot (022): the photo check of a card of an Autopilot post (null on every other card)
  check_state text constraint cards_check_state_check check (check_state is null or check_state in ('pending', 'passed', 'failed', 'removed')),
  check_note text constraint cards_check_note_len check (check_note is null or char_length(check_note) <= 300),
  remakes int not null default 0,
  -- the front card (023): where its title is stamped (null on every other card); a re-stamp keeps it
  title_pos text constraint cards_title_pos_check check (title_pos is null or title_pos in ('top', 'bottom')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (kind = 'preview' or post_id is not null)
);
create index if not exists cards_queue on public.cards (status, queued_at) where status in ('queued', 'restamp');
create index if not exists cards_post on public.cards (post_id, position);
-- 010: at most one closing card per post
create unique index if not exists cards_one_cta on public.cards (post_id) where kind = 'cta';
-- 023: at most one front card per post
create unique index if not exists cards_one_cover on public.cards (post_id) where kind = 'cover';

-- Autopilot (022)
-- One run = one press of "Make N days". At most one run is active (running / waiting / paused) at a time.
create table if not exists public.autopilot_runs (
  id uuid primary key default gen_random_uuid(),
  status text not null default 'running' constraint autopilot_runs_status_check
    check (status in ('running', 'waiting', 'paused', 'done', 'stopped')),
  days int not null constraint autopilot_runs_days_check check (days between 1 and 7),
  first_day date not null,
  message text constraint autopilot_runs_message_len check (message is null or char_length(message) <= 500),
  events jsonb not null default '[]'::jsonb,
  input_tokens bigint not null default 0,
  output_tokens bigint not null default 0,
  tick_until timestamptz,
  created_at timestamptz not null default now(),
  finished_at timestamptz,
  updated_at timestamptz not null default now()
);
create unique index if not exists autopilot_runs_one_active on public.autopilot_runs ((true)) where status in ('running', 'waiting', 'paused');

-- One row per planned post of a run.
create table if not exists public.autopilot_items (
  id uuid primary key default gen_random_uuid(),
  run_id uuid not null references public.autopilot_runs (id) on delete cascade,
  day date not null,
  slot text not null constraint autopilot_items_slot_check check (slot in ('morning', 'afternoon')),
  gender text not null constraint autopilot_items_gender_check check (gender in ('boy', 'girl')),
  scheduled_for timestamptz not null,
  letter text constraint autopilot_items_letter_check check (letter is null or letter ~ '^[A-Z]$'),
  name_theme text constraint autopilot_items_name_theme_len check (name_theme is null or char_length(name_theme) between 1 and 60),
  name_count int not null constraint autopilot_items_name_count_check check (name_count between 1 and 30),
  post_id uuid references public.posts (id) on delete set null,
  state text not null default 'planned' constraint autopilot_items_state_check
    check (state in ('planned', 'naming', 'making', 'checking', 'scheduled', 'held')),
  lookalike_done boolean not null default false,
  attempts int not null default 0,
  note text constraint autopilot_items_note_len check (note is null or char_length(note) <= 500),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint autopilot_items_label check ((letter is null) <> (name_theme is null)),
  constraint autopilot_items_one_slot unique (run_id, day, slot)
);
create index if not exists autopilot_items_run on public.autopilot_items (run_id, scheduled_for);
alter table public.themes drop constraint if exists themes_preview_fk;
alter table public.themes add constraint themes_preview_fk foreign key (preview_card_id) references public.cards (id) on delete set null;

-- ---------------------------------------------------------------- name reels (026)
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
  position int not null check (position between 0 and 31),  -- 027: up to 30 names (was 20)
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

-- ---------------------------------------------------------------- updated_at
create or replace function public.touch_updated_at() returns trigger language plpgsql as $$
begin new.updated_at := now(); return new; end $$;

do $$ declare t text; begin
  foreach t in array array['settings', 'worker_status', 'themes', 'posts', 'names', 'cards', 'shop_orders', 'autopilot_runs', 'autopilot_items', 'name_reels', 'name_reel_slides'] loop
    execute format('drop trigger if exists touch on public.%I', t);
    execute format('create trigger touch before update on public.%I for each row execute function public.touch_updated_at()', t);
  end loop;
end $$;

-- ---------------------------------------------------------------- post status follows its cards
create or replace function public.refresh_post(p_post uuid) returns void language plpgsql as $$
declare v_status text; v_open int;
begin
  if p_post is null then return; end if;
  select status into v_status from public.posts where id = p_post;
  if not found or v_status = 'posted' then return; end if;
  -- A text-only restamp of a card that already has an image does not block readiness:
  -- the post stays ready (no "Post ready" chime on every text edit) while the text updates.
  -- A post with no cards left (v_open = 0) has nothing to wait for, so it is ready, not stuck generating.
  select count(*) filter (where status <> 'done' and not (status = 'restamp' and card_path is not null))
    into v_open from public.cards where post_id = p_post;
  if v_open = 0 then
    update public.posts set status = 'ready' where id = p_post and status <> 'ready';
    update public.names set status = 'used' where post_id = p_post and status = 'reserved';
  else
    update public.posts set status = 'generating' where id = p_post and status <> 'generating';
  end if;
end $$;

create or replace function public.cards_after_change() returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' then
    perform public.refresh_post(old.post_id);
    return old;
  end if;
  perform public.refresh_post(new.post_id);
  if new.kind = 'preview' and new.status = 'done' then
    update public.themes set preview_card_id = new.id where id = new.theme_id and preview_card_id is distinct from new.id;
  end if;
  return new;
end $$;

drop trigger if exists cards_after_change on public.cards;
create trigger cards_after_change after insert or delete or update of status on public.cards
  for each row execute function public.cards_after_change();

-- ---------------------------------------------------------------- create_post
create or replace function public.create_post(p jsonb) returns jsonb language plpgsql as $$
declare
  v_existing uuid; v_post uuid; v_ids uuid[]; v_locked int; v_theme public.themes%rowtype;
  v_theme_id uuid := (p->>'theme_id')::uuid;
begin
  select id into v_existing from public.posts where request_id = (p->>'request_id')::uuid;
  if found then return jsonb_build_object('status', 'ok', 'post_id', v_existing); end if;

  select array_agg((c->>'name_id')::uuid) into v_ids from jsonb_array_elements(p->'cards') c;
  if v_ids is null or array_length(v_ids, 1) = 0 then
    return jsonb_build_object('status', 'error', 'reason', 'The plan has no cards.');
  end if;

  select * into v_theme from public.themes where id = v_theme_id for update;
  if not found or v_theme.status <> 'available' or v_theme.gender <> p->>'gender' then
    return jsonb_build_object('status', 'conflict', 'reason', 'theme');
  end if;

  select count(*) into v_locked from (
    select id from public.names
    where id = any (v_ids) and status = 'available' and gender = p->>'gender' and style = p->>'style'
    for update
  ) s;
  if v_locked <> array_length(v_ids, 1) then
    return jsonb_build_object('status', 'conflict', 'reason', 'names');
  end if;

  insert into public.posts (request_id, post_date, gender, style, theme_id, caption, title_font, meaning_font, mark_font, subject_age)
  values ((p->>'request_id')::uuid, (p->>'post_date')::date, p->>'gender', p->>'style', v_theme_id, coalesce(p->>'caption', ''),
          nullif(btrim(p->>'title_font'), ''), nullif(btrim(p->>'meaning_font'), ''), nullif(btrim(p->>'mark_font'), ''),
          nullif(btrim(p->>'subject_age'), ''))
  returning id into v_post;

  insert into public.cards (post_id, theme_id, kind, position, name_id, name, meaning, shot, prompt, seed, order_index)
  select v_post, v_theme_id, 'post', (c->>'position')::int, (c->>'name_id')::uuid, c->>'name', c->>'meaning',
         c->>'shot', c->>'prompt', (c->>'seed')::bigint, (c->>'position')::int
  from jsonb_array_elements(p->'cards') c;

  update public.names n set status = 'reserved', post_id = v_post, position = (c->>'position')::int
  from jsonb_array_elements(p->'cards') c where n.id = (c->>'name_id')::uuid;

  update public.themes set status = 'used', used_on = (p->>'post_date')::date where id = v_theme_id;

  return jsonb_build_object('status', 'ok', 'post_id', v_post);
exception when unique_violation then
  select id into v_existing from public.posts where request_id = (p->>'request_id')::uuid;
  return jsonb_build_object('status', 'ok', 'post_id', v_existing);
end $$;

-- ---------------------------------------------------------------- create_series (011)
-- Both parts of an A–Z series (A–M, N–Z) in one transaction: one shared theme, idempotent per request_id (= series_id),
-- names locked like create_post. Part 2 is created a millisecond after part 1 (newest-first lists read Part 2, Part 1).
create or replace function public.create_series(p jsonb) returns jsonb language plpgsql as $$
declare
  v_req uuid := (p->>'request_id')::uuid;
  v_theme_id uuid := (p->>'theme_id')::uuid;
  v_theme public.themes%rowtype;
  v_ids uuid[]; v_locked int; v_part jsonb; v_n int := 0; v_post uuid; v_posts uuid[] := '{}';
begin
  select array_agg(id order by series_part) into v_posts from public.posts where series_id = v_req;
  if v_posts is not null then return jsonb_build_object('status', 'ok', 'post_ids', to_jsonb(v_posts)); end if;
  v_posts := '{}';

  if jsonb_typeof(p->'parts') is distinct from 'array' or jsonb_array_length(p->'parts') <> 2 then
    return jsonb_build_object('status', 'error', 'reason', 'A series has two parts.');
  end if;
  if exists (select 1 from jsonb_array_elements(p->'parts') part
             where jsonb_typeof(part->'cards') is distinct from 'array' or jsonb_array_length(part->'cards') = 0) then
    return jsonb_build_object('status', 'error', 'reason', 'A part of the series has no cards.');
  end if;
  select array_agg((c->>'name_id')::uuid) into v_ids
    from jsonb_array_elements(p->'parts') part, jsonb_array_elements(part->'cards') c;
  if (select count(distinct x) from unnest(v_ids) x) <> array_length(v_ids, 1) then
    return jsonb_build_object('status', 'error', 'reason', 'A name is in the series twice.');
  end if;

  select * into v_theme from public.themes where id = v_theme_id for update;
  -- A twin request that held the theme lock until it committed: its series is visible now, so answer with it.
  select array_agg(id order by series_part) into v_posts from public.posts where series_id = v_req;
  if v_posts is not null then return jsonb_build_object('status', 'ok', 'post_ids', to_jsonb(v_posts)); end if;
  v_posts := '{}';
  if v_theme.id is null or v_theme.status <> 'available' or v_theme.gender <> p->>'gender' then
    return jsonb_build_object('status', 'conflict', 'reason', 'theme');
  end if;

  select count(*) into v_locked from (
    select id from public.names
    where id = any (v_ids) and status = 'available' and gender = p->>'gender' and style = 'single'
    for update
  ) s;
  if v_locked <> array_length(v_ids, 1) then
    return jsonb_build_object('status', 'conflict', 'reason', 'names');
  end if;

  for v_part in select value from jsonb_array_elements(p->'parts') loop
    v_n := v_n + 1;
    insert into public.posts (request_id, post_date, gender, style, theme_id, caption, title_font, meaning_font, mark_font, subject_age,
                              caption_style, hashtag_set, series, series_id, series_part, created_at)
    values (case when v_n = 1 then v_req else md5(v_req::text || '|part' || v_n)::uuid end,
            (p->>'post_date')::date, p->>'gender', 'single', v_theme_id, coalesce(v_part->>'caption', ''),
            nullif(btrim(p->>'title_font'), ''), nullif(btrim(p->>'meaning_font'), ''), nullif(btrim(p->>'mark_font'), ''),
            nullif(btrim(p->>'subject_age'), ''), nullif(btrim(v_part->>'caption_style'), ''), nullif(btrim(v_part->>'hashtag_set'), ''),
            'az', v_req, v_n, now() + (v_n - 1) * interval '1 millisecond')
    returning id into v_post;

    insert into public.cards (post_id, theme_id, kind, position, name_id, name, meaning, shot, prompt, seed, order_index)
    select v_post, v_theme_id, 'post', (c->>'position')::int, (c->>'name_id')::uuid, c->>'name', c->>'meaning',
           c->>'shot', c->>'prompt', (c->>'seed')::bigint, (c->>'position')::int
    from jsonb_array_elements(v_part->'cards') c;

    update public.names n set status = 'reserved', post_id = v_post, position = (c->>'position')::int
    from jsonb_array_elements(v_part->'cards') c where n.id = (c->>'name_id')::uuid;

    v_posts := v_posts || v_post;
  end loop;

  update public.themes set status = 'used', used_on = (p->>'post_date')::date where id = v_theme_id;

  return jsonb_build_object('status', 'ok', 'post_ids', to_jsonb(v_posts));
exception when unique_violation then
  select array_agg(id order by series_part) into v_posts from public.posts where series_id = v_req;
  if v_posts is null then return jsonb_build_object('status', 'error', 'reason', 'The series could not be saved. Try again.'); end if;
  return jsonb_build_object('status', 'ok', 'post_ids', to_jsonb(v_posts));
end $$;

-- ---------------------------------------------------------------- add_card
create or replace function public.add_card(p_post uuid, c jsonb) returns jsonb language plpgsql as $$
declare v_post public.posts%rowtype; v_card uuid; v_pos int;
begin
  select * into v_post from public.posts where id = p_post for update;
  if not found then return jsonb_build_object('status', 'error', 'reason', 'Post not found.'); end if;
  perform 1 from public.names
    where id = (c->>'name_id')::uuid and status = 'available' and gender = v_post.gender and style = v_post.style for update;
  if not found then return jsonb_build_object('status', 'conflict'); end if;
  select coalesce(max(position), 0) + 1 into v_pos from public.cards where post_id = p_post;
  insert into public.cards (post_id, theme_id, kind, position, name_id, name, meaning, shot, prompt, seed, order_index)
  values (p_post, v_post.theme_id, 'post', v_pos, (c->>'name_id')::uuid, c->>'name', c->>'meaning', c->>'shot', c->>'prompt',
          (c->>'seed')::bigint, v_pos)
  returning id into v_card;
  update public.names set status = 'reserved', post_id = p_post, position = v_pos where id = (c->>'name_id')::uuid;
  if v_post.status = 'posted' then update public.posts set status = 'generating' where id = p_post; end if;
  return jsonb_build_object('status', 'ok', 'card_id', v_card);
end $$;

-- ---------------------------------------------------------------- deletes (return storage paths for the caller to remove)
create or replace function public.delete_card(p_card uuid) returns jsonb language plpgsql as $$
declare v_paths jsonb; v_name uuid;
begin
  select coalesce(jsonb_agg(x) filter (where x is not null), '[]'::jsonb), max(name_id::text)::uuid
    into v_paths, v_name
  from public.cards, lateral unnest(array[photo_path, card_path]) x where id = p_card;
  update public.names set status = 'available', post_id = null, position = null where id = v_name and status in ('reserved', 'used');
  delete from public.cards where id = p_card;
  return jsonb_build_object('status', 'ok', 'paths', coalesce(v_paths, '[]'::jsonb));
end $$;

create or replace function public.delete_post(p_post uuid) returns jsonb language plpgsql as $$
declare v_paths jsonb; v_theme uuid;
begin
  select theme_id into v_theme from public.posts where id = p_post;
  if not found then return jsonb_build_object('status', 'ok', 'paths', '[]'::jsonb); end if;
  select coalesce(jsonb_agg(x) filter (where x is not null), '[]'::jsonb) into v_paths
  from public.cards, lateral unnest(array[photo_path, card_path]) x where post_id = p_post;
  update public.names set status = 'available', post_id = null, position = null where post_id = p_post;
  delete from public.posts where id = p_post;
  update public.themes set status = 'available', used_on = null
    where id = v_theme and not exists (select 1 from public.posts where theme_id = v_theme);
  return jsonb_build_object('status', 'ok', 'paths', v_paths);
end $$;

-- ---------------------------------------------------------------- swap_card_name (016)
-- swap_card_name: in ONE transaction, a post card takes an available name from the names table:
--   * the card (locked, version-guarded, never while it is being made) gets the name, the meaning, name_id and is
--     queued again: p_mode 'restamp' keeps the photo (Pillow only), 'regenerate' makes a new photo with p_seed;
--   * the new name is reserved for the post at the card's position ('used' straight away on a posted post, which
--     refresh_post never touches; a ready post flips it to 'used' through the card trigger as usual);
--   * the old name goes back to 'available' when it came from the names table and no other card uses it.
-- Answers {status: ok, mode} | {status: stale} (the card changed) | {status: taken} (the name is no longer available or
-- doesn't fit the post) | {status: error, reason}. Calling it again after it succeeded answers ok.
create or replace function public.swap_card_name(p_card uuid, p_name uuid, p_version int, p_meaning text, p_mode text, p_seed bigint)
returns jsonb language plpgsql as $$
declare v_card public.cards%rowtype; v_post public.posts%rowtype; v_name public.names%rowtype;
begin
  if p_mode not in ('restamp', 'regenerate') then
    return jsonb_build_object('status', 'error', 'reason', 'Unknown mode.');
  end if;
  select * into v_card from public.cards where id = p_card for update;
  if not found then return jsonb_build_object('status', 'error', 'reason', 'Card not found.'); end if;
  if v_card.kind <> 'post' or v_card.post_id is null then
    return jsonb_build_object('status', 'error', 'reason', 'Only the name cards of a post take a name.');
  end if;
  if v_card.name_id = p_name then return jsonb_build_object('status', 'ok', 'mode', p_mode); end if;
  if v_card.version <> p_version or v_card.status = 'generating' then return jsonb_build_object('status', 'stale'); end if;

  select * into v_post from public.posts where id = v_card.post_id for update;
  if not found then return jsonb_build_object('status', 'error', 'reason', 'Post not found.'); end if;
  select * into v_name from public.names
    where id = p_name and status = 'available' and gender = v_post.gender and style = v_post.style for update;
  if not found then return jsonb_build_object('status', 'taken'); end if;

  if v_card.name_id is not null then
    update public.names set status = 'available', post_id = null, position = null
      where id = v_card.name_id and status in ('reserved', 'used')
        and not exists (select 1 from public.cards where name_id = v_card.name_id and id <> p_card);
  end if;
  update public.names
    set status = case when v_post.status = 'posted' then 'used' else 'reserved' end,
        post_id = v_card.post_id, position = v_card.position,
        meaning = coalesce(nullif(btrim(p_meaning), ''), meaning)
    where id = p_name;

  if p_mode = 'restamp' then
    update public.cards set name = v_name.name, meaning = coalesce(nullif(btrim(p_meaning), ''), v_name.meaning), name_id = p_name,
      status = 'restamp', claimed_at = null, error = null, version = v_card.version + 1, queued_at = now()
      where id = p_card;
  else
    update public.cards set name = v_name.name, meaning = coalesce(nullif(btrim(p_meaning), ''), v_name.meaning), name_id = p_name,
      status = 'queued', claimed_at = null, started_at = null, finished_at = null, error = null, attempts = 0,
      version = v_card.version + 1, seed = p_seed, queued_at = now()
      where id = p_card;
  end if;
  return jsonb_build_object('status', 'ok', 'mode', p_mode);
end $$;

-- ---------------------------------------------------------------- posts by initials (017)
-- set_name_origin: a fresh two-word name's origin ("Latin · Irish", the Name Nest card's chip; no US rank for a pair).
-- Only when the names.origin column exists (015_name_nest.sql): a project without it simply has no origins.
create or replace function public.set_name_origin(p_name uuid, p_origin text) returns void language plpgsql as $$
begin
  if nullif(btrim(coalesce(p_origin, '')), '') is null then return; end if;
  if not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'names' and column_name = 'origin') then
    return;
  end if;
  execute 'update public.names set origin = $1 where id = $2' using left(btrim(p_origin), 40), p_name;
end $$;

-- create_initials_post: a whole post by initials in ONE transaction, idempotent per request_id (a double press makes one
-- post). Each card says where its name comes from: source 'available' (name_id: locked, reserved like create_post),
-- 'new' (a fresh AI name: inserted into names as a reserved two-word name of the post) or 'used' (name_id: a name used
-- before, re-checked and locked, left as it is; the card gets name_id null). Answers {status: ok, post_id} |
-- {status: conflict, reason: theme | names} (the app re-plans) | {status: error, reason}.
create or replace function public.create_initials_post(p jsonb) returns jsonb language plpgsql as $$
declare
  v_req uuid := (p->>'request_id')::uuid;
  v_gender text := p->>'gender';
  v_theme_id uuid := (p->>'theme_id')::uuid;
  v_theme public.themes%rowtype;
  v_existing uuid; v_post uuid; v_avail uuid[]; v_used uuid[]; v_c jsonb; v_name uuid; v_pos int;
begin
  select id into v_existing from public.posts where request_id = v_req;
  if found then return jsonb_build_object('status', 'ok', 'post_id', v_existing); end if;

  if coalesce(p->>'initials', '') !~ '^[A-Z]{2}$' then
    return jsonb_build_object('status', 'error', 'reason', 'Pick two initials, A to Z.');
  end if;
  if jsonb_typeof(p->'cards') is distinct from 'array' or jsonb_array_length(p->'cards') = 0 then
    return jsonb_build_object('status', 'error', 'reason', 'The plan has no cards.');
  end if;
  if exists (select 1 from jsonb_array_elements(p->'cards') c
             where coalesce(c->>'source', '') not in ('available', 'new', 'used')
                or nullif(btrim(c->>'name'), '') is null or nullif(btrim(c->>'meaning'), '') is null
                or (c->>'source' <> 'new' and c->>'name_id' is null)) then
    return jsonb_build_object('status', 'error', 'reason', 'A card of the plan is not valid.');
  end if;
  if (select count(distinct lower(btrim(c->>'name'))) from jsonb_array_elements(p->'cards') c) <> jsonb_array_length(p->'cards') then
    return jsonb_build_object('status', 'error', 'reason', 'A name is in the plan twice.');
  end if;
  select array_agg((c->>'name_id')::uuid) filter (where c->>'source' = 'available'),
         array_agg((c->>'name_id')::uuid) filter (where c->>'source' = 'used')
    into v_avail, v_used from jsonb_array_elements(p->'cards') c;

  select * into v_theme from public.themes where id = v_theme_id for update;
  -- A twin request that held the theme lock until it committed: its post is visible now, so answer with it.
  select id into v_existing from public.posts where request_id = v_req;
  if found then return jsonb_build_object('status', 'ok', 'post_id', v_existing); end if;
  if v_theme.id is null or v_theme.status <> 'available' or v_theme.gender <> v_gender then
    return jsonb_build_object('status', 'conflict', 'reason', 'theme');
  end if;

  if v_avail is not null and (select count(*) from (
      select id from public.names where id = any (v_avail) and status = 'available' and gender = v_gender and style = 'two-word'
      for update) s) <> array_length(v_avail, 1) then
    return jsonb_build_object('status', 'conflict', 'reason', 'names');
  end if;
  if v_used is not null and (select count(*) from (
      select n.id from public.names n
      where n.id = any (v_used) and n.gender = v_gender and n.style = 'two-word'
        and (n.status = 'used' or (n.status = 'reserved'
             and not exists (select 1 from public.posts q where q.id = n.post_id and q.status = 'generating')))
      for update) s) <> array_length(v_used, 1) then
    return jsonb_build_object('status', 'conflict', 'reason', 'names');
  end if;
  if exists (select 1 from jsonb_array_elements(p->'cards') c join public.names n on lower(n.name) = lower(btrim(c->>'name'))
             where c->>'source' = 'new') then
    return jsonb_build_object('status', 'conflict', 'reason', 'names');
  end if;

  insert into public.posts (request_id, post_date, gender, style, theme_id, caption, title_font, meaning_font, mark_font, subject_age,
                            caption_style, hashtag_set, initials)
  values (v_req, (p->>'post_date')::date, v_gender, 'two-word', v_theme_id, coalesce(p->>'caption', ''),
          nullif(btrim(p->>'title_font'), ''), nullif(btrim(p->>'meaning_font'), ''), nullif(btrim(p->>'mark_font'), ''),
          nullif(btrim(p->>'subject_age'), ''), nullif(btrim(p->>'caption_style'), ''), nullif(btrim(p->>'hashtag_set'), ''),
          p->>'initials')
  returning id into v_post;

  for v_c in select value from jsonb_array_elements(p->'cards') loop
    v_pos := (v_c->>'position')::int;
    v_name := null;
    if v_c->>'source' = 'new' then
      insert into public.names (name, meaning, gender, style, status, post_id, position)
      values (btrim(v_c->>'name'), btrim(v_c->>'meaning'), v_gender, 'two-word', 'reserved', v_post, v_pos)
      returning id into v_name;
      perform public.set_name_origin(v_name, v_c->>'origin');
    elsif v_c->>'source' = 'available' then
      v_name := (v_c->>'name_id')::uuid;
      update public.names set status = 'reserved', post_id = v_post, position = v_pos where id = v_name;
    end if;
    insert into public.cards (post_id, theme_id, kind, position, name_id, name, meaning, shot, prompt, seed, order_index)
    values (v_post, v_theme_id, 'post', v_pos, v_name, btrim(v_c->>'name'), btrim(v_c->>'meaning'),
            v_c->>'shot', v_c->>'prompt', (v_c->>'seed')::bigint, v_pos);
  end loop;

  update public.themes set status = 'used', used_on = (p->>'post_date')::date where id = v_theme_id;

  return jsonb_build_object('status', 'ok', 'post_id', v_post);
exception when unique_violation then
  -- The same request committed meanwhile (answer with its post), or a fresh name was just added elsewhere (re-plan).
  select id into v_existing from public.posts where request_id = v_req;
  if v_existing is null then return jsonb_build_object('status', 'conflict', 'reason', 'names'); end if;
  return jsonb_build_object('status', 'ok', 'post_id', v_existing);
end $$;

-- add_initials_card: "Add card" on a post by initials, with the same three sources as create_initials_post. The name
-- must not be on the post already. Answers {status: ok, card_id} | {status: conflict} (re-plan) | {status: error, reason}.
create or replace function public.add_initials_card(p_post uuid, c jsonb) returns jsonb language plpgsql as $$
declare v_post public.posts%rowtype; v_card uuid; v_pos int; v_name uuid; v_src text := c->>'source';
begin
  select * into v_post from public.posts where id = p_post for update;
  if not found then return jsonb_build_object('status', 'error', 'reason', 'Post not found.'); end if;
  if v_post.initials is null then return jsonb_build_object('status', 'error', 'reason', 'This post is not a post by initials.'); end if;
  if coalesce(v_src, '') not in ('available', 'new', 'used') or nullif(btrim(c->>'name'), '') is null
     or nullif(btrim(c->>'meaning'), '') is null or (v_src <> 'new' and c->>'name_id' is null) then
    return jsonb_build_object('status', 'error', 'reason', 'The card is not valid.');
  end if;
  if exists (select 1 from public.cards where post_id = p_post and kind = 'post' and lower(name) = lower(btrim(c->>'name'))) then
    return jsonb_build_object('status', 'conflict');
  end if;
  if v_src = 'available' then
    perform 1 from public.names
      where id = (c->>'name_id')::uuid and status = 'available' and gender = v_post.gender and style = 'two-word' for update;
    if not found then return jsonb_build_object('status', 'conflict'); end if;
  elsif v_src = 'used' then
    perform 1 from public.names n
      where n.id = (c->>'name_id')::uuid and n.gender = v_post.gender and n.style = 'two-word'
        and (n.status = 'used' or (n.status = 'reserved'
             and not exists (select 1 from public.posts q where q.id = n.post_id and q.status = 'generating')))
      for update;
    if not found then return jsonb_build_object('status', 'conflict'); end if;
  elsif exists (select 1 from public.names where lower(name) = lower(btrim(c->>'name'))) then
    return jsonb_build_object('status', 'conflict');
  end if;

  select coalesce(max(position), 0) + 1 into v_pos from public.cards where post_id = p_post;
  if v_src = 'new' then
    insert into public.names (name, meaning, gender, style, status, post_id, position)
    values (btrim(c->>'name'), btrim(c->>'meaning'), v_post.gender, 'two-word', 'reserved', p_post, v_pos)
    returning id into v_name;
    perform public.set_name_origin(v_name, c->>'origin');
  elsif v_src = 'available' then
    v_name := (c->>'name_id')::uuid;
    update public.names set status = 'reserved', post_id = p_post, position = v_pos where id = v_name;
  end if;
  insert into public.cards (post_id, theme_id, kind, position, name_id, name, meaning, shot, prompt, seed, order_index)
  values (p_post, v_post.theme_id, 'post', v_pos, v_name, btrim(c->>'name'), btrim(c->>'meaning'), c->>'shot', c->>'prompt',
          (c->>'seed')::bigint, v_pos)
  returning id into v_card;
  if v_post.status = 'posted' then update public.posts set status = 'generating' where id = p_post; end if;
  return jsonb_build_object('status', 'ok', 'card_id', v_card);
exception when unique_violation then
  return jsonb_build_object('status', 'conflict');
end $$;

-- swap_initials_card_name: the card dialog's "My names" on a post by initials. Like swap_card_name (016), but the name
-- may also be one used before: an available name is reserved for the post (name_id set); a reusable used name is left
-- as it is and the card takes its text with name_id null. The card's old name goes back to 'available' when it came
-- from the names table and no other card uses it. Answers like swap_card_name: ok | stale | taken | error.
create or replace function public.swap_initials_card_name(p_card uuid, p_name uuid, p_version int, p_meaning text, p_mode text, p_seed bigint)
returns jsonb language plpgsql as $$
declare v_card public.cards%rowtype; v_post public.posts%rowtype; v_name public.names%rowtype; v_new uuid; v_meaning text;
begin
  if p_mode not in ('restamp', 'regenerate') then
    return jsonb_build_object('status', 'error', 'reason', 'Unknown mode.');
  end if;
  select * into v_card from public.cards where id = p_card for update;
  if not found then return jsonb_build_object('status', 'error', 'reason', 'Card not found.'); end if;
  if v_card.kind <> 'post' or v_card.post_id is null then
    return jsonb_build_object('status', 'error', 'reason', 'Only the name cards of a post take a name.');
  end if;
  select * into v_post from public.posts where id = v_card.post_id for update;
  if not found then return jsonb_build_object('status', 'error', 'reason', 'Post not found.'); end if;
  if v_post.initials is null then return jsonb_build_object('status', 'error', 'reason', 'This post is not a post by initials.'); end if;
  select * into v_name from public.names where id = p_name;
  if not found then return jsonb_build_object('status', 'taken'); end if;
  -- Calling it again after it succeeded answers ok.
  if v_card.name_id = p_name or (v_card.name_id is null and lower(v_card.name) = lower(v_name.name)) then
    return jsonb_build_object('status', 'ok', 'mode', p_mode);
  end if;
  if v_card.version <> p_version or v_card.status = 'generating' then return jsonb_build_object('status', 'stale'); end if;

  select * into v_name from public.names n
    where n.id = p_name and n.gender = v_post.gender and n.style = 'two-word'
      and (n.status in ('available', 'used') or (n.status = 'reserved'
           and not exists (select 1 from public.posts q where q.id = n.post_id and q.status = 'generating')))
    for update;
  if not found then return jsonb_build_object('status', 'taken'); end if;
  if exists (select 1 from public.cards where post_id = v_card.post_id and id <> p_card and kind = 'post' and lower(name) = lower(v_name.name)) then
    return jsonb_build_object('status', 'taken');
  end if;

  if v_card.name_id is not null then
    update public.names set status = 'available', post_id = null, position = null
      where id = v_card.name_id and status in ('reserved', 'used')
        and not exists (select 1 from public.cards where name_id = v_card.name_id and id <> p_card);
  end if;
  v_meaning := coalesce(nullif(btrim(p_meaning), ''), v_name.meaning);
  if v_name.status = 'available' then
    v_new := p_name;
    update public.names
      set status = case when v_post.status = 'posted' then 'used' else 'reserved' end,
          post_id = v_card.post_id, position = v_card.position, meaning = v_meaning
      where id = p_name;
  end if;

  if p_mode = 'restamp' then
    update public.cards set name = v_name.name, meaning = v_meaning, name_id = v_new,
      status = 'restamp', claimed_at = null, error = null, version = v_card.version + 1, queued_at = now()
      where id = p_card;
  else
    update public.cards set name = v_name.name, meaning = v_meaning, name_id = v_new,
      status = 'queued', claimed_at = null, started_at = null, finished_at = null, error = null, attempts = 0,
      version = v_card.version + 1, seed = p_seed, queued_at = now()
      where id = p_card;
  end if;
  return jsonb_build_object('status', 'ok', 'mode', p_mode);
end $$;

-- ---------------------------------------------------------------- worker: claim + stuck recovery
drop function if exists public.claim_next_card();
create or replace function public.claim_next_card(p_restamp_only boolean default false) returns jsonb language plpgsql as $$
declare v_card public.cards%rowtype; v_job text; v_post public.posts%rowtype;
begin
  select * into v_card from public.cards
  where claimed_at is null and status in ('restamp', 'queued')
    and (not p_restamp_only or status = 'restamp')
  order by (status = 'restamp') desc, queued_at
  limit 1 for update skip locked;
  if not found then return null; end if;

  v_job := case when v_card.status = 'restamp' then 'restamp' else 'generate' end;
  update public.cards set
    claimed_at = now(), started_at = now(), error = null,
    status = case when v_job = 'generate' then 'generating' else 'restamp' end,
    attempts = attempts + case when v_job = 'generate' then 1 else 0 end
  where id = v_card.id
  returning * into v_card;

  select * into v_post from public.posts where id = v_card.post_id;
  return jsonb_build_object(
    'job', v_job, 'card', to_jsonb(v_card), 'post_date', v_post.post_date,
    'gender_label', case v_post.gender when 'boy' then 'Boy' when 'girl' then 'Girl' else null end,
    'style_label', case v_post.style when 'two-word' then 'Two-word' when 'single' then 'Single' else null end,
    'fonts', case when v_post.title_font is null and v_post.meaning_font is null and v_post.mark_font is null then null
      else jsonb_build_object('title_font', v_post.title_font, 'meaning_font', v_post.meaning_font, 'mark_font', v_post.mark_font) end);
end $$;

create or replace function public.requeue_stuck_cards() returns int language plpgsql as $$
declare v_n int;
begin
  with stuck as (
    select id, status, attempts from public.cards
    where claimed_at < now() - interval '5 minutes' and status in ('generating', 'restamp')
    for update skip locked
  )
  update public.cards c set
    claimed_at = null, started_at = null,
    status = case when s.status = 'generating' and s.attempts >= 3 then 'failed' when s.status = 'generating' then 'queued' else 'restamp' end,
    error = case when s.status = 'generating' and s.attempts >= 3 then 'Gave up after 3 tries: the PC stopped responding in the middle of this card.' else null end,
    queued_at = now()
  from stuck s where c.id = s.id;
  get diagnostics v_n = row_count;
  return v_n;
end $$;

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

-- ---------------------------------------------------------------- worker: one claim per poll (020, 022, 025, 026)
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

-- ---------------------------------------------------------------- the names PDF shop (019)
-- The server's shop key, checked against the stored hash (never callable from outside: the functions below use it).
create or replace function public.shop_secret_ok(p_secret text) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select char_length(coalesce(p_secret, '')) >= 32
    and exists (select 1 from public.shop_secrets where id = 1 and key_hash = sha256(convert_to(p_secret, 'UTF8')));
$$;

-- Is the shop open (the owner's switch on, and the key linked is THIS server's key), and how many approved names each
-- edition has (names skipped only as "Not a US name" count too: they are still sold).
create or replace function public.shop_info(p_secret text) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select jsonb_build_object(
    'enabled', coalesce((select shop_enabled from public.settings where id = 1), false),
    'ready', public.shop_secret_ok(p_secret),
    'counts', jsonb_build_object(
      'girl_single', (select count(*) from public.names where gender = 'girl' and style = 'single' and (status in ('available', 'reserved', 'used') or (status = 'skip' and autopilot_note = 'Not a US name'))),
      'girl_combo', (select count(*) from public.names where gender = 'girl' and style = 'two-word' and (status in ('available', 'reserved', 'used') or (status = 'skip' and autopilot_note = 'Not a US name'))),
      'boy_single', (select count(*) from public.names where gender = 'boy' and style = 'single' and (status in ('available', 'reserved', 'used') or (status = 'skip' and autopilot_note = 'Not a US name'))),
      'boy_combo', (select count(*) from public.names where gender = 'boy' and style = 'two-word' and (status in ('available', 'reserved', 'used') or (status = 'skip' and autopilot_note = 'Not a US name')))));
$$;

-- A pending order, made by our server only (it needs the shop key, so the honeypot and the network limit cannot be
-- skipped by calling this directly). The price comes from the server's pack config (the webhook checks the paid amount
-- against both). p_ignore_pause: the server's owner-only TEST mode may order while the shop switch is off.
-- Rate limits: 5 orders per email and 10 per network (hashed IP) an hour, 120 in any 10 minutes for the whole shop,
-- counted under a lock so calls at the same moment cannot pass them together.
-- Answers {status: ok, id, token} | {status: error, reason: forbidden | closed | invalid | rate_limited | busy}.
create or replace function public.create_shop_order(p_pack text, p_product text, p_amount int, p_currency text,
  p_buyer text, p_email text, p_fb text, p_ip_hash text, p_ignore_pause boolean, p_secret text) returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_buyer text := regexp_replace(btrim(coalesce(p_buyer, '')), '\s+', ' ', 'g');
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_fb text := nullif(regexp_replace(btrim(coalesce(p_fb, '')), '\s+', ' ', 'g'), '');
  v_ip text := nullif(lower(btrim(coalesce(p_ip_hash, ''))), '');
  v_token text;
  v_id uuid;
begin
  if not public.shop_secret_ok(p_secret) then return jsonb_build_object('status', 'error', 'reason', 'forbidden'); end if;
  if not coalesce(p_ignore_pause, false) and not coalesce((select shop_enabled from public.settings where id = 1), false) then
    return jsonb_build_object('status', 'error', 'reason', 'closed');
  end if;
  if coalesce(p_product, '') not in ('girl', 'boy', 'both') or p_amount is null or p_amount not between 100 and 10000000
    or coalesce(p_currency, '') !~ '^[A-Z]{3}$' or char_length(coalesce(p_pack, '')) not between 1 and 40
    or char_length(v_buyer) not between 2 and 80 or v_buyer ~ '[[:cntrl:]<>]'
    or char_length(v_email) not between 6 and 254 or v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'
    or (v_fb is not null and (char_length(v_fb) > 80 or v_fb ~ '[[:cntrl:]<>]'))
    or (v_ip is not null and v_ip !~ '^[0-9a-f]{32,64}$') then
    return jsonb_build_object('status', 'error', 'reason', 'invalid');
  end if;
  -- one order at a time from here on (until this transaction ends), so the limits below hold
  perform pg_advisory_xact_lock(hashtext('public.create_shop_order'));
  -- unpaid orders older than a day are over (a PayMongo checkout lasts 24 hours)
  update public.shop_orders set status = 'expired' where status = 'pending' and created_at < now() - interval '1 day';
  if (select count(*) from public.shop_orders where email = v_email and created_at > now() - interval '1 hour') >= 5
    or (v_ip is not null and (select count(*) from public.shop_orders where ip_hash = v_ip and created_at > now() - interval '1 hour') >= 10) then
    return jsonb_build_object('status', 'error', 'reason', 'rate_limited');
  end if;
  if (select count(*) from public.shop_orders where created_at > now() - interval '10 minutes') >= 120 then
    return jsonb_build_object('status', 'error', 'reason', 'busy');
  end if;
  -- 3 random v4 UUIDs = 366 random bits from the server's strong random source, as 96 hex characters
  v_token := replace(gen_random_uuid()::text || gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
  insert into public.shop_orders (token, pack, product, amount, currency, buyer_name, email, fb_name, ip_hash)
    values (v_token, p_pack, p_product, p_amount, p_currency, v_buyer, v_email, v_fb, v_ip)
    returning id into v_id;
  return jsonb_build_object('status', 'ok', 'id', v_id, 'token', v_token);
end $$;

-- What the thanks page shows for a token (null = no such order). The PDF password only once the order is paid.
create or replace function public.get_shop_order_status(p_token text) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare o public.shop_orders%rowtype;
begin
  if coalesce(p_token, '') !~ '^[0-9a-f]{96}$' then return null; end if;
  select * into o from public.shop_orders where token = p_token;
  if not found then return null; end if;
  return jsonb_build_object(
    'id', o.id,
    'status', case when o.status = 'pending' and o.created_at < now() - interval '1 day' then 'expired' else o.status end,
    'product', o.product, 'amount', o.amount, 'currency', o.currency, 'buyer_name', o.buyer_name, 'email', o.email,
    'pack', o.pack, 'created_at', o.created_at, 'paid_at', o.paid_at, 'checkout_id', o.checkout_id,
    'password', case when o.status = 'paid' then o.password end,
    'downloads', o.downloads, 'max_downloads', 5,
    'expires_at', case when o.status = 'paid' then o.paid_at + interval '7 days' end,
    'emailed', o.emailed_at is not null);
end $$;

-- The server keeps the PayMongo checkout session id on its order (needs the shop key).
create or replace function public.attach_shop_checkout(p_order uuid, p_checkout_id text, p_secret text) returns boolean
language plpgsql volatile security definer set search_path = public, pg_temp as $$
begin
  if not public.shop_secret_ok(p_secret) or char_length(coalesce(p_checkout_id, '')) not between 1 and 100 then return false; end if;
  update public.shop_orders set checkout_id = p_checkout_id where id = p_order and status = 'pending' and checkout_id is null;
  return found;
end $$;

-- The thanks page's own check with PayMongo: allowed at most once every 10 seconds and 60 times per pending order
-- (needs the shop key). true = go ahead and ask PayMongo now.
create or replace function public.claim_shop_check(p_token text, p_secret text) returns boolean
language plpgsql volatile security definer set search_path = public, pg_temp as $$
begin
  if not public.shop_secret_ok(p_secret) or coalesce(p_token, '') !~ '^[0-9a-f]{96}$' then return false; end if;
  update public.shop_orders set checks = checks + 1, last_checked_at = now()
    where token = p_token and status = 'pending' and checks < 60
      and (last_checked_at is null or last_checked_at < now() - interval '10 seconds');
  return found;
end $$;

-- PayMongo says the order is paid (webhook, or the server's own check of the checkout session): needs the shop key,
-- the order's exact amount, currency and product, and its checkout session. Idempotent: a paid order answers already = true
-- and keeps its first password (the email goes out once). A late payment of an expired / failed order still counts.
-- Answers {status: ok, already, id, token, email, buyer_name, product, password, pack} |
-- {status: error, reason: forbidden | not_found | mismatch | invalid | duplicate_payment}.
create or replace function public.mark_shop_order_paid(p_order uuid, p_checkout_id text, p_payment_id text, p_amount int,
  p_currency text, p_product text, p_password text, p_secret text) returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare o public.shop_orders%rowtype;
begin
  if not public.shop_secret_ok(p_secret) then return jsonb_build_object('status', 'error', 'reason', 'forbidden'); end if;
  select * into o from public.shop_orders where id = p_order for update;
  if not found then return jsonb_build_object('status', 'error', 'reason', 'not_found'); end if;
  if o.status <> 'paid' then
    if p_amount is distinct from o.amount or upper(coalesce(p_currency, '')) is distinct from o.currency or p_product is distinct from o.product
      or (o.checkout_id is not null and p_checkout_id is distinct from o.checkout_id) then
      return jsonb_build_object('status', 'error', 'reason', 'mismatch');
    end if;
    if char_length(coalesce(p_password, '')) not between 8 and 64 or char_length(coalesce(p_payment_id, '')) not between 1 and 100 then
      return jsonb_build_object('status', 'error', 'reason', 'invalid');
    end if;
    if exists (select 1 from public.shop_orders where payment_id = p_payment_id and id <> o.id) then
      return jsonb_build_object('status', 'error', 'reason', 'duplicate_payment');
    end if;
    update public.shop_orders set status = 'paid', paid_at = now(), payment_id = p_payment_id, paid_amount = p_amount,
      checkout_id = coalesce(o.checkout_id, p_checkout_id), password = p_password
      where id = o.id returning * into o;
    return jsonb_build_object('status', 'ok', 'already', false, 'id', o.id, 'token', o.token, 'email', o.email,
      'buyer_name', o.buyer_name, 'product', o.product, 'password', o.password, 'pack', o.pack);
  end if;
  return jsonb_build_object('status', 'ok', 'already', true, 'id', o.id, 'token', o.token, 'email', o.email,
    'buyer_name', o.buyer_name, 'product', o.product, 'password', o.password, 'pack', o.pack);
end $$;

-- The server notes the delivery email: sent (p_error null) or why it failed (shown on the Orders page).
create or replace function public.note_shop_order_email(p_order uuid, p_error text, p_secret text) returns boolean
language plpgsql volatile security definer set search_path = public, pg_temp as $$
begin
  if not public.shop_secret_ok(p_secret) then return false; end if;
  if p_error is null then
    update public.shop_orders set emailed_at = now(), email_error = null where id = p_order and status = 'paid';
  else
    update public.shop_orders set email_error = left(p_error, 300) where id = p_order and status = 'paid';
  end if;
  return found;
end $$;

-- The buyer's download: only a paid order, within 7 days of payment, at most 5 times. This call reserves one download;
-- the server gives it back (release_shop_download) when the PDF could not be made. Answers
-- {status: ok, product, buyer_name, email, password, pack, downloads, names: [{name, meaning, gender, style, status,
-- origin, meaning_category}]} | {status: error, reason: not_found | unpaid | expired | limit}.
create or replace function public.download_shop_order(p_token text) returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare o public.shop_orders%rowtype; v_names jsonb;
begin
  if coalesce(p_token, '') !~ '^[0-9a-f]{96}$' then return jsonb_build_object('status', 'error', 'reason', 'not_found'); end if;
  select * into o from public.shop_orders where token = p_token for update;
  if not found then return jsonb_build_object('status', 'error', 'reason', 'not_found'); end if;
  if o.status <> 'paid' then return jsonb_build_object('status', 'error', 'reason', 'unpaid'); end if;
  if o.paid_at < now() - interval '7 days' then return jsonb_build_object('status', 'error', 'reason', 'expired'); end if;
  if o.downloads >= 5 then return jsonb_build_object('status', 'error', 'reason', 'limit'); end if;
  update public.shop_orders set downloads = downloads + 1, last_download_at = now() where id = o.id;
  -- to_jsonb(n)->>'origin': names.origin exists only after 015_name_nest.sql
  select coalesce(jsonb_agg(jsonb_build_object('name', n.name, 'meaning', n.meaning, 'gender', n.gender, 'style', n.style,
      'status', n.status, 'origin', to_jsonb(n)->>'origin', 'meaning_category', n.meaning_category, 'autopilot_note', n.autopilot_note) order by n.name), '[]'::jsonb)
    into v_names
    from public.names n
    where (n.status in ('available', 'reserved', 'used') or (n.status = 'skip' and n.autopilot_note = 'Not a US name'))
      and (o.product = 'both' or n.gender = o.product);
  return jsonb_build_object('status', 'ok', 'product', o.product, 'buyer_name', o.buyer_name, 'email', o.email,
    'password', o.password, 'pack', o.pack, 'downloads', o.downloads + 1, 'names', v_names);
end $$;

-- A reserved download whose PDF could not be made is given back (needs the shop key).
create or replace function public.release_shop_download(p_token text, p_secret text) returns boolean
language plpgsql volatile security definer set search_path = public, pg_temp as $$
begin
  if not public.shop_secret_ok(p_secret) or coalesce(p_token, '') !~ '^[0-9a-f]{96}$' then return false; end if;
  update public.shop_orders set downloads = downloads - 1 where token = p_token and status = 'paid' and downloads > 0;
  return found;
end $$;

-- The owner's app links the server's shop key (Orders > Link payments) and checks it is still the same.
create or replace function public.set_shop_secret(p_secret text) returns boolean
language plpgsql volatile security definer set search_path = public, pg_temp as $$
begin
  if char_length(coalesce(p_secret, '')) < 32 then return false; end if;
  insert into public.shop_secrets (id, key_hash, updated_at) values (1, sha256(convert_to(p_secret, 'UTF8')), now())
    on conflict (id) do update set key_hash = excluded.key_hash, updated_at = now();
  return true;
end $$;

create or replace function public.shop_secret_matches(p_secret text) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select public.shop_secret_ok(p_secret);
$$;

-- @supabase-only begin
-- ---------------------------------------------------------------- security
alter table public.settings enable row level security;
alter table public.worker_status enable row level security;
alter table public.themes enable row level security;
alter table public.posts enable row level security;
alter table public.names enable row level security;
alter table public.cards enable row level security;
alter table public.exports enable row level security;
alter table public.shop_orders enable row level security;
alter table public.autopilot_runs enable row level security;
alter table public.autopilot_items enable row level security;
alter table public.name_reels enable row level security;
alter table public.name_reel_slides enable row level security;
-- shop_secrets: RLS on and no policy at all (only the shop functions read it)
alter table public.shop_secrets enable row level security;

do $$ declare t text; begin
  foreach t in array array['settings', 'themes', 'posts', 'names', 'cards', 'exports', 'shop_orders', 'autopilot_runs', 'autopilot_items', 'name_reels', 'name_reel_slides'] loop
    execute format('drop policy if exists owner_all on public.%I', t);
    execute format('create policy owner_all on public.%I for all to authenticated using (true) with check (true)', t);
  end loop;
end $$;
drop policy if exists owner_read on public.worker_status;
create policy owner_read on public.worker_status for select to authenticated using (true);

-- Explicit grants (idempotent): the app runs as authenticated, the worker as service_role.
-- RLS above still limits what each role can see; anon gets no table access.
grant usage on schema public to authenticated, service_role;
grant select, insert, update, delete on all tables in schema public to authenticated, service_role;
revoke all on all tables in schema public from anon;
revoke all on public.shop_secrets from anon, authenticated;

revoke execute on function public.claim_next_card(boolean) from public, anon, authenticated;
revoke execute on function public.requeue_stuck_cards() from public, anon, authenticated;
grant execute on function public.claim_next_card(boolean) to service_role;
grant execute on function public.requeue_stuck_cards() to service_role;
revoke execute on function public.claim_next_name_reel_step(boolean) from public, anon, authenticated;
revoke execute on function public.requeue_stuck_name_reels() from public, anon, authenticated;
grant execute on function public.claim_next_name_reel_step(boolean) to service_role;
grant execute on function public.requeue_stuck_name_reels() to service_role;
revoke execute on function public.claim_next_job(boolean, boolean, boolean) from public, anon, authenticated;
grant execute on function public.claim_next_job(boolean, boolean, boolean) to service_role;
revoke execute on function public.create_post(jsonb) from public, anon;
revoke execute on function public.add_card(uuid, jsonb) from public, anon;
revoke execute on function public.delete_card(uuid) from public, anon;
revoke execute on function public.delete_post(uuid) from public, anon;
revoke execute on function public.refresh_post(uuid) from public, anon;
revoke execute on function public.create_series(jsonb) from public, anon;
revoke execute on function public.swap_card_name(uuid, uuid, int, text, text, bigint) from public, anon;
revoke execute on function public.set_name_origin(uuid, text) from public, anon;
revoke execute on function public.create_initials_post(jsonb) from public, anon;
revoke execute on function public.add_initials_card(uuid, jsonb) from public, anon;
revoke execute on function public.swap_initials_card_name(uuid, uuid, int, text, text, bigint) from public, anon;
grant execute on function public.create_post(jsonb), public.add_card(uuid, jsonb), public.delete_card(uuid),
  public.delete_post(uuid), public.refresh_post(uuid), public.create_series(jsonb),
  public.swap_card_name(uuid, uuid, int, text, text, bigint), public.set_name_origin(uuid, text), public.create_initials_post(jsonb), public.add_initials_card(uuid, jsonb),
  public.swap_initials_card_name(uuid, uuid, int, text, text, bigint) to authenticated, service_role;
-- the names PDF shop (019): the public pages call these with the anon key; the key and owner functions stay closed
revoke execute on function public.shop_secret_ok(text) from public, anon, authenticated;
revoke execute on function public.shop_info(text) from public;
revoke execute on function public.create_shop_order(text, text, int, text, text, text, text, text, boolean, text) from public;
revoke execute on function public.claim_shop_check(text, text) from public;
revoke execute on function public.release_shop_download(text, text) from public;
revoke execute on function public.get_shop_order_status(text) from public;
revoke execute on function public.attach_shop_checkout(uuid, text, text) from public;
revoke execute on function public.mark_shop_order_paid(uuid, text, text, int, text, text, text, text) from public;
revoke execute on function public.note_shop_order_email(uuid, text, text) from public;
revoke execute on function public.download_shop_order(text) from public;
revoke execute on function public.set_shop_secret(text) from public, anon;
revoke execute on function public.shop_secret_matches(text) from public, anon;
grant execute on function public.shop_info(text), public.create_shop_order(text, text, int, text, text, text, text, text, boolean, text),
  public.get_shop_order_status(text), public.attach_shop_checkout(uuid, text, text), public.claim_shop_check(text, text),
  public.mark_shop_order_paid(uuid, text, text, int, text, text, text, text), public.note_shop_order_email(uuid, text, text),
  public.download_shop_order(text), public.release_shop_download(text, text) to anon, authenticated, service_role;
grant execute on function public.set_shop_secret(text), public.shop_secret_matches(text) to authenticated, service_role;

-- ---------------------------------------------------------------- storage
insert into storage.buckets (id, name, public) values ('cards', 'cards', false) on conflict (id) do nothing;
drop policy if exists cards_read on storage.objects;
create policy cards_read on storage.objects for select to authenticated using (bucket_id = 'cards');
drop policy if exists cards_delete on storage.objects;
create policy cards_delete on storage.objects for delete to authenticated using (bucket_id = 'cards');
insert into storage.buckets (id, name, public) values ('name-reels', 'name-reels', false) on conflict (id) do nothing;
drop policy if exists name_reels_read on storage.objects;
create policy name_reels_read on storage.objects for select to authenticated using (bucket_id = 'name-reels');
drop policy if exists name_reels_delete on storage.objects;
create policy name_reels_delete on storage.objects for delete to authenticated using (bucket_id = 'name-reels');

-- ---------------------------------------------------------------- realtime
alter table public.cards replica identity full;
alter table public.posts replica identity full;
alter table public.name_reels replica identity full;
alter table public.name_reel_slides replica identity full;
do $$ declare t text; begin
  foreach t in array array['cards', 'posts', 'worker_status', 'themes', 'names', 'name_reels', 'name_reel_slides'] loop
    begin execute format('alter publication supabase_realtime add table public.%I', t);
    exception when duplicate_object then null; end;
  end loop;
end $$;
-- @supabase-only end
