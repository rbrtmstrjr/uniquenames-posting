# Name Reels Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The app makes 9:16 slideshow reels of 8 baby names. Each reel has new photos, ElevenLabs narration,
PC-made music and smooth transitions, and is posted or scheduled to the Facebook Page from the app.

**Architecture:**
- The PC worker (Python) makes the media: photos in ComfyUI, voice through ElevenLabs, music in ACE-Step, and
  frames drawn with Pillow and encoded with ffmpeg. It claims reel steps through `claim_next_job`, always after
  cards.
- The web app picks the names (Autopilot's `pickNames`, with a reel stock rule), plans the slides, writes the
  caption, shows progress live, and posts through the Facebook Reels API.
- Migration 026 adds `name_reels`, `name_reel_slides`, `names.name_reel_id`, three settings columns, the `name-reels`
  bucket and the claim functions.

**Tech Stack:**
- Next.js 16, Supabase (PostgREST, storage, realtime), vitest with PGlite;
- Python 3 worker with Pillow, numpy and imageio-ffmpeg (all already installed on the PC);
- ComfyUI (Z-Image, ACE-Step 1.5), ElevenLabs REST, Facebook Graph v26.0.

**Spec:** `docs/superpowers/specs/2026-12-06-name-reels-design.md` (approved; it governs). Branch
`feature/name-reels`, worktree `<scratchpad>/name-reels-wt` (node_modules is a junction to the main folder).

## Global Constraints
- **Never touch the main repo folder** `c:/Users/rober/OneDrive/Documents/uniquenames-posting`: the live worker runs
  from it. Work only in the worktree.
- **No `next build` in the worktree**, because the junction breaks it. The final build runs in a fresh clone.
- **Database naming:** never reuse a name that 025 drops:
  - tables `reels`, `reel_scenes`, `reel_themes`, `reel_voices`;
  - settings columns `reel_max_images`, `reel_voice_path`, `reel_voice_id`, `reel_speed`, `reel_music`,
    `reel_music_volume`, `reel_theme_id`, `reel_labels`;
  - functions `reel_next_step`, `claim_next_reel_step`, `claim_next_voice_sample`, `claim_next_theme_preview`,
    `requeue_stuck_reels`;
  - storage policies `reels_read`, `reels_delete`, `reels_voice_refs_insert`.
- **New names:**
  - tables `name_reels`, `name_reel_slides`;
  - columns `names.name_reel_id`, `settings.elevenlabs_voice_id`, `settings.voice_sample_path`,
    `settings.voice_sample_voice_id`, `settings.voice_sample_claimed_at`;
  - functions `claim_next_name_reel_step(boolean)`, `requeue_stuck_name_reels()`;
  - bucket `name-reels`, policies `name_reels_read`, `name_reels_delete`.
- **`claim_next_job(p_comfy_ok boolean, p_music boolean, p_requeue boolean)`** keeps its signature and grants.
  - Cards are always first. Its card part stays as in 025.
  - New kind: `{kind:'reel', job, autopilot}`.
- **A reel never changes `names.status`.** Posts ignore reels; reels use `names.name_reel_id` only.
- **Reel stock** (spec "Names: the reel list"):
  - `name_reel_id is null`, and `status in ('available','used')`;
  - the reel's gender and style;
  - the letter, if any (`startsWith`);
  - the US check when `usGateOn()`.
- **Video:**
  - 1080×1920, 30 fps, H.264 `yuv420p`, AAC 192k, `+faststart`;
  - hard cap 85 s;
  - safe zone: no text in the top 12%, bottom 25% or right 12%; the name and meaning sit between 35% and 65% of
    the height.
- **Timing:** each slide lasts its voice line plus 0.6 s. The hook has 0.3 s of music before the voice. Transitions
  last 0.4 s and rotate `crossfade` → `swipe_up` → `zoom_through`.
- **Audio:**
  - the voice at 48 kHz;
  - music at 18% volume, ducked about 9 dB under the voice (sidechain), running 2 s past the last line, with a 2 s
    fade;
  - a soft whoosh at each transition, made with ffmpeg;
  - master to -14 LUFS, true peak -1.5 dB (two-pass loudnorm).
- **ElevenLabs:**
  - `POST https://api.elevenlabs.io/v1/text-to-speech/{voice_id}?output_format=mp3_44100_128`;
  - header `xi-api-key`;
  - body `{"text": ..., "model_id": "eleven_multilingual_v2", "voice_settings": {"stability": 0.5, "similarity_boost": 0.75, "style": 0.0, "use_speaker_boost": true}}`;
  - the key only in `worker.env` as `ELEVENLABS_API_KEY`. Never in the website, never printed.
- **Facebook:** the Reels API (start → `rupload.facebook.com` with the `file_url` header → finish with
  `video_state=PUBLISHED|SCHEDULED`).
  - Schedule window as posts: `SCHEDULE_MIN_MS` / `SCHEDULE_MAX_MS` in `lib/facebook/schedule.ts`.
  - **No agent makes live Facebook, ElevenLabs or Supabase calls.** Tests use fakes. Live checks are done by the
    owner.
- **Testing runs:** on this PC run `npx vitest run <files>`, `npm test`, `npx tsc --noEmit` and `npm run lint` (all
  under PowerShell if Bash fails), and `cd worker && python -m unittest discover`.
- **Line endings:** keep each file's existing endings. Many are CRLF in the working copy, and byte-compare tests
  exist. Prefer the Edit tool and never `sed -i`.
- **Git:**
  - `git add` explicit paths only. The owner has unrelated uncommitted files.
  - Commit messages end with a blank line and `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- **Next.js 16 (AGENTS.md):** read `node_modules/next/dist/docs/` before using an unfamiliar API. Never export a
  non-async-function value from a `"use server"` file.
- **Packs:** client components import `@/packs/shared`, never `@/packs`.
  - Unique Names pack snapshot entries that exist today must not change. New reel entries are fine.
  - Name Nest changes only by its new reel texts.
- **Plain English** in every UI string and error. Errors are user-facing ("ElevenLabs: out of credits. Top up, then
  press Try again.").

---

### Task 1: Worker audio (ElevenLabs voice, ACE-Step music, the mix)

**Files:**
- Create `worker/reel_voice.py`, `worker/reel_music.py`, `worker/reel_mix.py`.
- Tests: `worker/test_reel_voice.py`, `worker/test_reel_music.py`, `worker/test_reel_mix.py`.
- Reference only (git history): `git show 6b6ce4c:worker/music.py` and `git show 6b6ce4c:worker/reel_audio.py`.

**Interfaces (Produces):**
```python
# reel_voice.py
MODEL = "eleven_multilingual_v2"
OUTPUT_FORMAT = "mp3_44100_128"
class ElevenLabs:
    def __init__(self, api_key, opener=urllib.request.urlopen, timeout=60, sleep=time.sleep): ...
    def speak(self, voice_id: str, text: str) -> bytes   # mp3 bytes; retries 429/5xx up to 4 times (1,2,4,8 s)
def voice_key(voice_id: str, text: str) -> str          # sha1(voice_id + "\n" + text)[:16]
def mp3_to_wav48(mp3: bytes) -> bytes                   # ffmpeg (imageio_ffmpeg.get_ffmpeg_exe()) -> 48 kHz mono s16 WAV
def wav_seconds(wav: bytes) -> float
# reel_music.py  (brought back from 6b6ce4c music.py: TAGS, ace_step_graph, comfy_audio, make_bed)
MODEL_FILES = {"UNETLoader": "acestep_v1.5_turbo.safetensors", "DualCLIPLoader": ("qwen_0.6b_ace15.safetensors", "qwen_1.7b_ace15.safetensors"), "VAELoader": "ace_1.5_vae.safetensors"}
def missing_models(comfy_url: str, get=http_json) -> list[str]   # asks GET /object_info/<Loader>; [] = all there
def make_bed(comfy_url, seconds, seed, timeout, beat=None, ns=None) -> bytes   # FLAC bytes
# reel_mix.py
def voice_track(lines: list[tuple[float, bytes]], total: float) -> bytes   # (start_s, wav48) placed on one 48 kHz track
def whoosh_wav(seconds=0.5) -> bytes                                        # ffmpeg anoisesrc + band filter + fade
def mix(voice: bytes, music_flac: bytes | None, whooshes_at: list[float], total: float, workdir: str) -> bytes  # mastered 48 kHz stereo WAV
```
- **Error mapping in `speak`:** raise `render.JobError` with these exact texts:
  - 401 with `detail.status == "quota_exceeded"`, or 402: `"ElevenLabs: out of credits. Top up, then press Try again."`
  - other 401: `"ElevenLabs: the API key in worker.env was refused. Check ELEVENLABS_API_KEY."`
  - 404, or `detail.status == "voice_not_found"`: `"ElevenLabs: voice not found. Check the voice ID in Settings > Reels."`
  - other 4xx: `"ElevenLabs refused the line: <detail.message[:200]>"`
  - 429/5xx still failing after the retries: `"ElevenLabs is not answering. Try again later."`
- **`missing_models`** returns the missing file names. The music step raises
  `JobError("Music model missing: <files> (see docs/SETUP.md, Name Reels)")`.
- **`mix`:**
  - `music_flac=None` is allowed only in tests, giving voice and whooshes only;
  - ffmpeg graph: music `volume=0.18`, then `sidechaincompress` keyed by the voice (threshold 0.02, ratio 6,
    attack 50 ms, release 400 ms), giving about 9 dB of ducking. Then `amix` voice + music + whooshes. Then
    `loudnorm` two-pass: measure with `print_format=json`, then `I=-14:TP=-1.5:LRA=11` with the measured values and
    `linear=true`. Music `afade` out for the last 2 s;
  - each whoosh peaks about 12 dB under the voice peak.

- [ ] **Step 1: Write the failing tests.**
  - **test_reel_voice:**
    - a fake opener records the URL, method, headers and JSON body. Assert the URL ends with
      `/v1/text-to-speech/VOICE?output_format=mp3_44100_128`, the header is `xi-api-key: KEY`, `model_id` is
      `eleven_multilingual_v2`, and the text is unchanged;
    - each error-mapping case above, using fake `HTTPError`s with JSON bodies, gives its exact message;
    - 429 then 200 retries and succeeds (fake sleep);
    - `voice_key` is deterministic and changes with the voice or the text;
    - `mp3_to_wav48` on a 0.5 s mp3 made with ffmpeg in the test gives a 48000 Hz WAV of about 0.5 s
      (`wav_seconds`).
  - **test_reel_music:**
    - `ace_step_graph` uses the three model files;
    - `missing_models` with a fake `get` returning lists without `acestep_v1.5_turbo.safetensors` gives
      `["acestep_v1.5_turbo.safetensors"]`, and an all-present fake gives `[]`;
    - `comfy_audio` tests copied and adapted from history (fake HTTP).
  - **test_reel_mix:**
    - `voice_track` puts a 1 s tone at 2.0 s into a 5 s track: silence before 1.95 s, signal at 2.1 s, total
      5.0 s ±1 frame;
    - `whoosh_wav` gives a 0.5 s non-silent WAV;
    - `mix` with a tone voice and generated noise as the music: the output is 48 kHz stereo, the measured
      integrated loudness is -14 ±1 LUFS (run ffmpeg `ebur128` in the test), and the duration equals `total`.
- [ ] **Step 2:** run `cd worker && python -m unittest test_reel_voice test_reel_music test_reel_mix` and check they
  fail on the missing modules.
- [ ] **Step 3:** implement the three modules to the interfaces. Bring `ace_step_graph`, `comfy_audio`,
  `make_bed`, `TAGS`, `POLL_SECONDS` and `BEAT_SECONDS` back from `git show 6b6ce4c:worker/music.py`, and drop the
  old mix code there (`clamp_volume` and so on). Adapt the loudnorm two-pass and the sidechain from
  `git show 6b6ce4c:worker/reel_audio.py`. Comments at the top of each file say what the module does, in the
  repo's style.
- [ ] **Step 4:** run the new tests, then the whole worker suite (`python -m unittest discover`). All pass.
- [ ] **Step 5:** commit
  `feat(name-reels): worker audio - ElevenLabs voice, ACE-Step music, mix and master`.

---

### Task 2: Worker video and the look test (OWNER GATE)

**Files:**
- Create `worker/reel_video.py`, `worker/reel_look_test.py`.
- Test: `worker/test_reel_video.py`.
- Reference: `git show 6b6ce4c:worker/reel_frames.py` (the sub-pixel box crop from a 2× source, smoothstep).

**Interfaces:**
- **Consumes:**
  - Task 1's `ElevenLabs`, `mp3_to_wav48`, `wav_seconds`, `make_bed`, `missing_models`, `voice_track`,
    `whoosh_wav`, `mix`;
  - `render.ComfyRenderer.generate_photo(prompt, seed, width, height)`, `render.fit_to_size`,
    `render.text_style`, `render.fit_title`, `render.fit_meaning`;
  - `fonts.load_safe(font_id, weight, size)`.
- **Produces:**
```python
W, H, FPS = 1080, 1920, 30
SAFE = {"top": 0.12, "bottom": 0.25, "right": 0.12}
TEXT_BAND = (0.35, 0.65)
PAD_AFTER = 0.6; HOOK_LEAD = 0.3; TRANSITION = 0.4; MAX_SECONDS = 85.0
TRANSITIONS = ("crossfade", "swipe_up", "zoom_through")
@dataclass
class SlideMedia:
    kind: str            # "hook" | "name" | "closing"
    photo: "PIL.Image"   # any size; fitted to 2160x3840 once
    title: str           # hook: the hook title; name: the name; closing: the follow line
    meaning: str         # name slides only, else ""
    voice_seconds: float
@dataclass
class Segment:
    index: int; start: float; end: float; voice_at: float; transition_in: str | None
def timeline(slides: list[SlideMedia]) -> tuple[list[Segment], float]   # segments + total seconds (+2 s music tail on the last)
def text_layer(slide: SlideMedia, style: dict, handle: str) -> "PIL.Image"  # RGBA 1080x1920, text only inside the safe band
def frame_at(t: float, segs, slides, layers, sources) -> "PIL.Image"      # RGB 1080x1920
def encode(frames, audio_wav_path: str, out_mp4: str, fps=FPS) -> None   # pipes raw RGB into ffmpeg; writes out_mp4 + ".part" then renames
def render_reel(slides, style, handle, audio_wav: bytes, out_mp4: str, log=print) -> float  # returns seconds; raises JobError over MAX_SECONDS
```
- **Timing rules:**
  - slide k starts where slide k-1 ends minus `TRANSITION`, so they overlap during the transition;
  - a slide's length is `HOOK_LEAD (hook only) + voice_seconds + PAD_AFTER + TRANSITION`;
  - `voice_at` is the absolute time its line starts;
  - the last slide holds 2.0 s longer for the music tail.
- **Motion and text:**
  - zoom alternates in (1.00→1.06) and out (1.06→1.00) per slide with smoothstep, cropping a float box from a
    2160×3840 source with `Image.resize(box=...)`;
  - the name rises 40 px and fades in over 0.35 s from `voice_at`, and the meaning fades in 0.3 s later;
  - the hook title shows from the start of its slide;
  - the text layer uses the settings' title and meaning fonts (`text_style`), white with the soft shadow the cards
    use, plus the `@handle` small near the bottom of the text band.
- **Transitions:**
  - `crossfade` blends the two slides;
  - `swipe_up` moves both up by the eased fraction of H;
  - `zoom_through` scales the outgoing slide 1.0→1.15 while it fades and fades the incoming slide in.

**`reel_look_test.py`** is a command-line script and changes nothing in the database:
```
python reel_look_test.py --voice <ELEVENLABS_VOICE_ID> [--gender girl] [--letter S] [--names 8]
```
1. It loads `worker.env` (`SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `ELEVENLABS_API_KEY`, `COMFY_URL`) with
   `render.load_env` and never prints keys.
2. It reads, through `supa.Supa.select` only:
   - the settings row (fonts, handle);
   - 8 `available` single names of that gender (and letter) with a meaning;
   - the 10 newest card prompts (`kind = 'post'`, newest post).
3. It checks `missing_models`. If any are missing, it prints them and makes the reel without music.
4. It makes 10 photos at 1088×1920 with new seeds, replacing `Composition: square frame` with
   `Composition: tall vertical 9:16 frame` in each prompt, then fits them to 1080×1920.
5. It voices the lines:
   - hook: `"Unique baby {gender} names that start with {L}"`, or `"Unique baby {gender} names"` with no letter;
   - each name: `"{Name}. It means {meaning}."`;
   - closing: `"Follow for more baby names."`
6. It makes the music for `total + 2` seconds and mixes.
7. It renders to `<Pictures>\Unique Names\Reels\look-test <YYYY-MM-DD HHMM>.mp4` (`render.default_output_root()`,
   plus `Reels`).
8. It prints the time each phase took and the reel's length.

- [ ] **Step 1: Write the failing tests** in `test_reel_video.py`:
  - **timeline:**
    - for voice seconds [2.0, 1.5, 1.5] the starts are [0, 2.0+0.3+0.6, …] with the 0.4 s overlap;
    - the total includes the 2 s tail;
    - `voice_at` of the hook is 0.3;
    - transitions rotate crossfade, swipe_up, zoom_through, crossfade;
    - 85.1 s of voice raises `JobError` mentioning "85".
  - **text_layer:** for a long name and a meaning, the layer's non-transparent bounding box lies inside
    x < 0.88·W and 0.35·H ≤ y ≤ 0.65·H, except the handle row, which stays above 0.75·H.
  - **frame_at:**
    - the size is 1080×1920 RGB;
    - at `voice_at - 0.01` the name pixels are absent, and at `voice_at + 0.5` they are present (compare the
      text-band alpha);
    - mid-crossfade is a blend: the pixel mean lies between the two slides' means.
  - **encode** of 15 solid-color frames and 0.5 s of silence gives an MP4 that ffprobe (the imageio-ffmpeg
    binary, `-i`) reports as 1080x1920, h264, yuv420p, with an AAC stream. No `.part` file is left behind.
- [ ] **Step 2:** run them and check they fail.
- [ ] **Step 3:** implement `reel_video.py`, then `reel_look_test.py`. The script is not unit-tested beyond being
  importable (add an import test).
- [ ] **Step 4:** run the new tests and the full worker suite. All pass.
- [ ] **Step 5:** commit `feat(name-reels): worker video - slides, transitions, encode, and the look test script`.
- [ ] **Step 6 (controller, with the owner): run the look test.**
  1. The owner puts `ELEVENLABS_API_KEY=` in `worker.env` and gives a voice ID.
  2. The controller runs `python reel_look_test.py --voice <id>` from the **worktree's** worker folder. It reads the
     main folder's `worker.env` path through a `--env` option. Add `--env` to the script for this.
  3. If ACE-Step models are missing, tell the owner how to get them (ComfyUI Manager > Model Manager > search
     "ace step 1.5", the three files above).
  4. **The owner watches the MP4 and approves the look, voice and music before Task 3.** Fix requests become a
     small fix wave on Tasks 1–2.

---

### Task 3: Database 026

**Files:**
- Create `supabase/migrations/026_name_reels.sql`, `tests/sql/migration-026.test.ts`.
- Modify:
  - `supabase/schema.sql` (header line listing migrations, plus the new objects);
  - `lib/db/types.ts`;
  - `tests/sql/migration-025.test.ts`: narrow `reelLeftovers` to the exact 025 names listed in Global Constraints,
    not `~* 'reel'`; the header regex accepts `025_remove_reels.sql then 026_name_reels.sql`; the fresh-schema
    comparison applies 026;
  - append `026_name_reels.sql` to the full-chain arrays in migration-003, -009, -010, -011, -015, -017, -019, -020,
    -023, -025 and migration-v2 (`later` array).

**SQL (026):**
```sql
-- guard: 025 must have run (claim_next_job exists and public.reels does not)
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
alter table public.settings add column if not exists elevenlabs_voice_id text check (elevenlabs_voice_id is null or elevenlabs_voice_id ~ '^[A-Za-z0-9]{10,40}$');
alter table public.settings add column if not exists voice_sample_path text;
alter table public.settings add column if not exists voice_sample_voice_id text;
alter table public.settings add column if not exists voice_sample_claimed_at timestamptz;
-- touch triggers (public.touch_updated_at) on both tables; RLS + owner_all policies + realtime publication
-- (replica identity full) inside @supabase-only blocks, copying the posts/cards pattern; bucket 'name-reels'
-- (private) + policies name_reels_read / name_reels_delete (authenticated, bucket_id = 'name-reels').
```
- **`claim_next_name_reel_step(p_comfy_ok boolean) returns jsonb`** (invoker; service_role only):
  1. **Sample:** when `settings.elevenlabs_voice_id` is set and `voice_sample_voice_id is distinct from` it, and
     `voice_sample_claimed_at` is null or older than 5 min: set `voice_sample_claimed_at = now()` and return
     `{"step":"sample","voice_id":…}`.
  2. **Reels:** go through reels with `status = 'making'` and `claimed_at is null`, oldest first,
     `for update skip locked`. The next step of a reel is:
     - `voice`: some slide has `voice_path is null`;
     - `photo` (needs ComfyUI): some slide has `photo_path is null`. Take the lowest position;
     - `music` (needs ComfyUI): `music_path is null`;
     - `render`: `video_path is null`.
     - If none of these, set `status = 'ready'` and continue to the next reel.
  3. Skip a reel whose next step needs ComfyUI when `p_comfy_ok` is false.
  4. On a claim, set `claimed_at = now()` and `attempts = attempts + 1`, and return
     `{"step":…, "reel": to_jsonb(r), "slides": [to_jsonb(slide) …]}`:
     - for `photo`, the one slide;
     - for `voice`, the slides with null `voice_path`;
     - for `render`, all slides by position;
     - for `music`, none.
  5. Return null when there is nothing to do.
- **`requeue_stuck_name_reels() returns int`:**
  - `claimed_at < now() - interval '10 minutes'` clears `claimed_at`;
  - when `attempts >= 3`, set `status = 'attention'` and
    `error = coalesce(error, 'Gave up after 3 tries. Press Try again.')`.
- **`claim_next_job` is redefined:**
  - `requeue` also performs `requeue_stuck_name_reels()`;
  - after the card return:
    `v_reel := public.claim_next_name_reel_step(v_comfy); if v_reel is not null then return jsonb_build_object('kind','reel','job',v_reel,'autopilot',v_ap); end if;`;
  - then the existing `none`/null tail. The same revoke/grant block as 025.
- **The worker's save contract** (documented in the SQL comment):
  - a slide is written with `id=eq.X&version=eq.V`;
  - a reel with `id=eq.X&version=eq.V`;
  - every successful step resets `attempts = 0` and `claimed_at = null`;
  - zero rows matched means stale, so the uploads are dropped.
- **types.ts:**
  - `NameReelStatus = "making" | "ready" | "attention"`;
  - `NameReelRow`, `NameReelSlideRow` (every column);
  - `NameRow.name_reel_id?: string | null`;
  - `SettingsRow.elevenlabs_voice_id?`, `voice_sample_path?`, `voice_sample_voice_id?`, `voice_sample_claimed_at?`.

- [ ] **Step 1: Write the failing tests** in `migration-026.test.ts`, using the helpers and structure of
  migration-025.test.ts (`liveDb`, `supabaseLiveDb`, `shape`, `supabaseShape`):
  - the live chain through 025 plus 026 creates the tables, columns, index, checks and functions;
  - running 026 twice is safe, with data kept;
  - **claim order:**
    - with a queued card and a making reel, `claim_next_job` returns the card;
    - with no card, it returns `kind = 'reel'`;
    - the step order is voice → photo → music → render;
    - with `p_comfy_ok = false` a photo/music reel is skipped, while a voice/render reel is still claimed;
    - a claimed reel is not claimed again;
  - **sample:** a set voice with a different `voice_sample_voice_id` gives step `sample` once, not again within
    5 min;
  - **requeue:** a stale claim is cleared; the third stale attempt gives `attention` with the message;
  - all done: the claim marks the reel `ready` and returns null;
  - **Supabase blocks:** RLS and owner_all on both tables, realtime membership, the bucket and the two policies,
    `claim_next_job` and the new functions executable by service_role only;
  - **025 re-run after 026:** the `name_*` objects and `names.name_reel_id` remain (025 drops none of them).
    `claim_next_job` loses the reel branch, and re-running 026 restores it;
  - a fresh `schema.sql` equals live 025+026 (`shape` + `supabaseShape`).
- [ ] **Step 2:** run them and check they fail. Update migration-025.test.ts as listed in Files and confirm it still
  fails only where 026 is missing.
- [ ] **Step 3:** write 026 and `schema.sql` (header line: `… 025_remove_reels.sql then 026_name_reels.sql`), and
  append 026 to the chain arrays. Write the types.
- [ ] **Step 4:** run `npx vitest run tests/sql`, then `npm test`, `npx tsc --noEmit` and `npm run lint`. All pass.
- [ ] **Step 5:** commit `feat(name-reels): migration 026 - reel tables, reel name list, voice settings, claim with cards first`.

---

### Task 4: Worker reel steps (2.12.0)

**Files:**
- Create `worker/name_reels.py`, `worker/test_name_reels.py`.
- Modify:
  - `worker/jobs.py`: `VERSION = "2.12.0"`; `_run_claimed` gets `kind == "reel"`, which calls
    `self.reels.run(job)`; `Runner.__init__` gets `reels=None`; idle cleanup;
  - `worker/pages.py` `build_runner`: build `ReelSteps` with the page's or the global `ELEVENLABS_API_KEY` and the
    Reels output folder;
  - `worker/worker.env.example`: `ELEVENLABS_API_KEY=` with a comment;
  - `worker/test_jobs.py`, `worker/test_one_claim.py`, `worker/test_request_budget.py` (budget numbers if they
    change).

**Interfaces:**
- **Consumes:** Task 1 and 2 modules; `supa.Supa` (`select`, `update(table, match, values, returning)`, `upload`,
  `remove`, `download`); `render.JobError`; `render.default_output_root`; Task 3's claim payload.
- **Produces:**
```python
REEL_BUCKET = "name-reels"
SAMPLE_TEXT = "Hi mama! Here are some beautiful baby names you'll love."
class ReelSteps:
    def __init__(self, supa, renderer, eleven, output_root, cache_dir, log=print, beat=None): ...
    def run(self, job: dict) -> bool          # dispatch on job["step"]: sample | voice | photo | music | render
    def cleanup_due(self, now=None) -> int    # storage cleanup 2 days after posting; returns reels cleaned
```
- **Storage paths** (all in `name-reels`):
  - `photos/<reel>/<slide>-v<slide.version>.jpg`
  - `voice/<reel>/<slide>-<voice_key>.mp3`
  - `music/<reel>/v<reel.version>.flac`
  - `video/<reel>/v<reel.version>.mp4`
  - `samples/<voice_id>.mp3`
- **Steps** (every save uses the version-guarded match; a stale save removes its own uploads):
  - **sample:** speak `SAMPLE_TEXT`, upload, then update settings `voice_sample_path`, `voice_sample_voice_id` and
    `voice_sample_claimed_at = null`.
  - **voice:**
    - for each slide: the text is `slide.spoken`, and `key = voice_key(reel.voice_id, spoken)`;
    - speak → `mp3_to_wav48` → seconds → upload the mp3 → update the slide with `voice_path`, `voice_seconds`,
      `voice_key`;
    - then update the reel with `attempts = 0`, `claimed_at = null`;
    - with no `ELEVENLABS_API_KEY`: `JobError("ElevenLabs key missing: add ELEVENLABS_API_KEY to worker.env, then press Try again.")`;
    - with `reel.voice_id` null: `JobError("Pick a voice in Settings > Reels, then press Try again.")`.
  - **photo:** `renderer.generate_photo(slide.prompt, slide.seed, 1088, 1920)` → `fit_to_size(1080, 1920)` →
    `photo_look` like cards → JPEG 92 → upload → update the slide's `photo_path`. Remove the slide's older photo
    path after the save.
  - **music:** `missing_models` (raise if any) → `make_bed(seconds = estimated_total + 2)`, where
    `estimated_total` comes from the voice seconds (always known: voice comes before photos) → upload → update the
    reel's `music_path`.
  - **render:**
    - download the photos, voices and music (use the local cache);
    - build `SlideMedia` (hook title = `reel.title`; name slides = `slide.name` and `slide.meaning`, never
      `say_as`; closing = `reel.follow_line`);
    - `voice_track` + `mix` → `render_reel` into `<output_root>\Reels\<YYYY-MM-DD> <title>.mp4` (a `.part` then a
      rename);
    - upload the MP4 to `video/...`;
    - update the reel with `video_path`, `video_seconds`, `pc_path`, `status = 'ready'`, `attempts = 0`,
      `claimed_at = null`, `error = null`.
  - **On any failure** (a `JobError` message, or the plain "Something went wrong on your PC: …" as cards do):
    - `reel.attempts < 3` (the claim already counted this try): update with `error = message[:300]` and
      `claimed_at = null`. The status stays `making`, so the next poll tries again;
    - `attempts >= 3`: update with `status = 'attention'`, `error = message[:300]`, `claimed_at = null`;
    - **Try again** resets `attempts` to 0.
- **`cleanup_due`** runs at most once an hour from the idle path in `Runner`:
  - select reels with `video_path` not null, `files_removed_at` null, `fb_state` in (`published`, `scheduled`) and
    `fb_attempt_at` older than 2 days;
  - remove the video, music, voice files and every photo except the hook's;
  - set `video_path = null`, `music_path = null`, `files_removed_at = now`.
- **Heartbeat:** `busy = True` while a reel step runs, so the website shows the PC busy.

- [ ] **Step 1: Write the failing tests** (`test_name_reels.py` with a FakeSupa like test_jobs, a fake renderer, and
  fake ElevenLabs and music):
  - each step writes the right columns with the version-guarded match;
  - a stale save (0 rows) removes the uploads;
  - voice skips nothing and voices every slide given;
  - the missing key and voice messages;
  - `say_as` is never drawn (render passes `slide.name`);
  - a failure on tries 1–2 keeps the reel making with the error, and the 3rd sets attention;
  - the cleanup selects and removes the right paths, keeps the hook photo, and runs at most hourly;
  - `test_jobs`: `kind 'reel'` is routed to `ReelSteps.run`, and an unknown kind is still logged and skipped;
  - `test_one_claim`: unchanged arguments;
  - the request budget: the idle-day count rises by at most 24 (the hourly cleanup select).
- [ ] **Step 2:** run them and check they fail.
- [ ] **Step 3:** implement. Then
  `python -c "import main, jobs, name_reels; print(jobs.VERSION)"` prints 2.12.0.
- [ ] **Step 4:** run the full worker suite. All pass.
- [ ] **Step 5:** commit `feat(name-reels): worker 2.12.0 makes reel steps after cards (voice, photos, music, render) and cleans up storage`.

---

### Task 5: App: reel names, slide plan, create and edit actions

**Files:**
- Create:
  - `lib/name-reels/plan.ts` (pure, client-safe);
  - `lib/name-reels/prompts.ts`, `lib/name-reels/names.ts`, `lib/name-reels/create.ts`;
  - `lib/name-reels/caption.ts`, `lib/name-reels/history.ts`;
  - `lib/actions/name-reels.ts` (`"use server"`), `lib/data/name-reels.ts`.
- Modify:
  - `lib/autopilot/names-step.ts`: an optional `isStock` and the reel repo;
  - `lib/autopilot/wiring.ts`: export `suggest` as `autopilotSuggest`;
  - `packs/types.ts`, `packs/unique-names/*`, `packs/name-nest/*`: a `reels` block;
  - `tests/pack-snapshots.test.ts`: a new reel entry.
- Tests:
  - `tests/name-reels-plan.test.ts`, `tests/name-reels-names.test.ts`, `tests/name-reels-actions.test.ts`;
  - `tests/autopilot-names-step.test.ts` (the `isStock` default is unchanged).

**Interfaces:**
- **pickNames change:** `NamesDeps` gets `isStock?: (n: StockName) => boolean`. The default is
  `n.status === "available"`, so Autopilot is unchanged. `repo.allNames()` rows may carry `name_reel_id`.
- **The reel deps:**
  - `repo.allNames` selects `id, name, meaning, gender, style, status, autopilot_note, name_reel_id`;
  - `repo.skipName` is a **no-op** (a reel never skips names);
  - `setMeaning` and `addNames` are as Autopilot's (`supabaseRepo`);
  - `isStock = (n) => !n.name_reel_id && (n.status === "available" || n.status === "used")`;
  - the US check: when `usGateOn()`, stock names must also pass `keepUsNames([n], gender, { style })`;
  - `judge = judgeNames`, `suggest = autopilotSuggest`.
- **pack block (`NichePack.reels: PackReels`):**
```ts
export interface PackReels {
  hookTitle(p: { gender: Gender; letter?: string | null; nameTheme?: string | null }): string; // "Unique baby girl names that start with S" | "Baby boy names: Nature" style per pack
  nameLine(name: string, meaning: string): string;  // "Sienna. It means orange-red."
  followLines: readonly string[];                    // 6 short lines, e.g. "Follow for more baby names."
}
```
  - Unique Names: `hookTitle` gives `Unique baby ${gender} names that start with ${L}` / `Baby ${gender} names: ${theme}` / `Unique baby ${gender} names`.
  - `nameLine` strips a trailing period from the meaning and lowercases the first letter unless the meaning starts with a proper noun (keep it simple: leave the case as given).
- **lib/name-reels/plan.ts:**
```ts
export const REEL_NAMES = 8;
export const VERTICAL = "Composition: tall vertical 9:16 frame, the subject in the middle third of the frame";
export interface ReelSlidePlan { position: number; kind: "hook" | "name" | "closing"; name_id: string | null; name: string | null; meaning: string | null; spoken: string; prompt: string; seed: number; shot: string | null }
export function spokenFor(kind, o: { title?: string; name?: string; meaning?: string; sayAs?: string | null; follow?: string }, reels: PackReels): string
export function toVertical(prompt: string): string   // replaces "Composition: square frame" (throws if absent)
```
- **lib/name-reels/prompts.ts** (server): `reelPrompts(theme, gender, age, count, seedBase)` returns the hook
  prompt (`buildCoverPrompt`), the name prompts (`buildPrompt` with the shot specs used by posts) and the closing
  prompt (`buildCtaPrompt`), each through `toVertical`. Seeds come from `hashSeed(\`${reelId}|${position}\`)`.
- **lib/name-reels/create.ts:**
```ts
export interface CreateReelInput { gender: Gender; style: NameStyle; letter?: string | null; nameTheme?: string | null; themeId?: string; subjectAge?: AgeChoice; requestId: string }
export async function createReelCore(sb: SupabaseClient, input: CreateReelInput): Promise<ActionResult<{ reelId: string }>>
```
  1. Validate: exactly one of letter, nameTheme or neither; `generateLockReason(sb)`; `settings.elevenlabs_voice_id`
     set, else "Pick a voice in Settings > Reels first.".
  2. `pickNames` with the reel deps (name_count 8, deadline now + 240 s). Map the outcomes:
     - `hold` → `fail(why)`;
     - `retry` / `stop` → `fail(error)`.
  3. Theme: an explicit `themeId`, or `nextTheme(themes, gender)` **without marking it used**.
  4. Insert the reel (`title = pack.reels.hookTitle`, `follow_line` random from the pack, `voice_id` from settings),
     then the 10 slides.
  5. Set `names.name_reel_id` for the 8 names, guarded by `.is("name_reel_id", null)`. If fewer than 8 rows
     update, delete the reel and fail with "Some names were just used in another reel. Try again.".
  6. The caption: `reelCaption(...)` (below), saved on the reel.
- **lib/name-reels/caption.ts:** `reelCaption(sb, reel, names)` calls `aiCaption` (lib/ai/caption.ts) with
  `{ theme, gender, style, names, letter, nameTheme, settings, history: await loadReelHistory(sb) }` and returns
  `PostCaption`. `history.ts` `loadReelHistory` reads the latest 15 reels (`caption`, `caption_style`,
  `hashtag_set`) into a `CaptionHistory`.
- **Actions** (`lib/actions/name-reels.ts`; each is `requireOwner`, then work, then `revalidatePath("/reels")`):
  - `createReelAction(input: CreateReelInput): Promise<ActionResult<{ reelId: string }>>`
  - `swapReelNameAction(slideId: string)`:
    - the next good name from the reel list (`pickNames` with name_count 1, excluding this reel's names);
    - free the old name (`name_reel_id = null`) and take the new one;
    - update the slide's name, meaning and spoken, set `say_as = null`, `version + 1`, `voice_path = null`;
    - update the reel with `version + 1`, `video_path = null`, `status = 'making'`.
  - `remakeReelPhotoAction(slideId)`: a new seed, `photo_path = null`, `version + 1`; the reel is set to re-render
    as above.
  - `setSayAsAction(slideId, sayAs: string | null)`: validate 1–60 characters (letters, spaces, hyphens,
    apostrophes) or null; `spoken = spokenFor(...)`; `voice_path = null`; the reel is set to re-render.
  - `retryReelAction(reelId)`: `status = 'making'`, `attempts = 0`, `error = null`, `claimed_at = null`.
  - `deleteReelAction(reelId)`:
    - refused when `fb_state` is published, scheduled or publishing;
    - remove the reel's storage files (owner client, bucket `name-reels`, list by prefix);
    - delete the row (the names are freed by `on delete set null`).
  - `saveReelCaptionAction(reelId, caption)`, `rewriteReelCaptionAction(reelId)`.
  - Every re-render update is guarded with `.eq("version", current)`, like cards.
- **Data:** `listReels(): Promise<NameReelRow[]>` (newest 60) and
  `getReel(id): Promise<{ reel: NameReelRow; slides: NameReelSlideRow[] } | null>`.

- [ ] **Step 1: Write the failing tests:**
  - **plan:**
    - `toVertical` replaces the square phrase in the output of `buildPrompt`, `buildCoverPrompt` and
      `buildCtaPrompt` (call the real builders);
    - `spokenFor` uses `say_as` for the spoken name only;
    - the Unique Names and Name Nest `hookTitle` texts;
    - `nameLine`.
  - **names:**
    - `isStock` takes available and used names with a null `name_reel_id`, and rejects skip, pending, reserved and
      names already in a reel;
    - the reel deps never call the real skip;
    - Autopilot's default stock is unchanged (the existing names-step tests pass untouched).
  - **actions** (fakeSupabase, mocked `pickNames`, `aiCaption` and `generateLockReason`):
    - create inserts a reel and 10 slides (position 0 hook, 1–8 names, 9 closing) with vertical prompts, and sets
      `name_reel_id` with the `is null` guard;
    - a hold gives `fail`;
    - with no voice ID the create action fails with the Settings message;
    - swap frees the old name and bumps both versions;
    - remake and say-as re-render;
    - delete is refused for a scheduled reel and removes storage otherwise;
    - none of the actions writes `names.status`.
  - **pack snapshots:** add one entry, "reel texts", for Unique Names (the hook titles for letter, theme and none,
    one name line, the follow lines). Nothing else in the snapshot may change.
- [ ] **Step 2:** run them and check they fail.
- [ ] **Step 3:** implement.
- [ ] **Step 4:** run `npm test`, `npx tsc --noEmit` and `npm run lint`. All pass, and the snapshot diff is only the
  new entry.
- [ ] **Step 5:** commit `feat(name-reels): reel name list, slide plan, create and edit actions, reel captions`.

---

### Task 6: App: Reels pages, nav, Settings > Reels

**Files:**
- Create:
  - `app/(app)/reels/page.tsx`, `loading.tsx`;
  - `app/(app)/reels/new/page.tsx` (`export const maxDuration = 300`), `loading.tsx`;
  - `app/(app)/reels/[id]/page.tsx` (`maxDuration = 120`), `loading.tsx`, `not-found.tsx`;
  - `components/name-reels/reel-list.tsx`, `new-reel-form.tsx`, `reel-detail.tsx`, `slide-row.tsx`,
    `reel-progress.tsx`;
  - `components/settings/reel-voice.tsx`.
- Modify:
  - `components/shell/nav.tsx`: Reels `{ href: "/reels", label: "Reels", short: "Reels", icon: Clapperboard, phone: true }`
    after Posts, and `grid-cols-5`;
  - `components/skeletons/page-skeletons.tsx`: `ReelsSkeleton`, `NewReelSkeleton`, `ReelDetailSkeleton`;
  - `lib/realtime/signed-urls.ts`: `useSignedUrls(paths, bucket = "cards")` and
    `signedUrlsNow(paths, bucket = "cards")`; the cache is keyed by bucket and path;
  - `components/settings/settings-form.tsx`, `lib/actions/validate.ts`, `lib/actions/settings.ts`: a V26 group for
    `elevenlabs_voice_id`, with the PGRST204 fallback note "run supabase/migrations/026_name_reels.sql";
  - `app/(app)/settings/page.tsx`.
- Tests:
  - `tests/nav.test.tsx` (the exact list with Reels, 5 phone tabs);
  - `tests/skeletons.test.tsx`;
  - `tests/signed-urls.test.ts` (the default bucket is unchanged and a second bucket is separate);
  - `tests/new-reel-form.test.tsx`, `tests/reel-detail.test.tsx`, `tests/settings-form.test.tsx`,
    `tests/settings-actions*.test.ts`.

**Behaviour:**
- **`/reels`:**
  - `PageHeader` "Reels", with the action **New reel**, and the list;
  - each row: the hook photo thumbnail (signed from `name-reels`), the title, the date, and a status chip:
    - Making… (step);
    - Ready;
    - Needs attention;
    - Scheduled for <manilaLabel>;
    - Posted;
  - empty state: "No reels yet. Make your first one."
- **`/reels/new`:**
  - Boy/Girl, Single/Two-word (Single default), a topic Segmented (Letter A–Z | Name theme from
    `settings.autopilot_name_themes` parsed by lib/autopilot/name-themes.ts | None);
  - the photoshoot theme Select (`genderThemes[0]` labelled "(next)"), the child age (`AGE_CHOICES`, default
    random);
  - **Generate** (`callAction(createReelAction)`) is disabled with `GenerateLockNote` when the PC is offline,
    and with "Pick a voice in Settings > Reels first." when no voice is saved;
  - while it runs: "Picking 8 names… this can take up to 3 minutes.";
  - on ok: `router.push(/reels/<id>)`.
- **`/reels/[id]`** (`useRealtimeRows` on `name_reels` with `id=eq` and on `name_reel_slides` with `reel_id=eq`):
  - progress: Voice x/10 → Photos x/10 → Music → Video, from the columns;
  - the error and a **Try again** button when `attention`;
  - a `<video controls playsInline>` with the signed `video_path` when ready, max height 70vh, 9:16;
  - the slide list: a thumbnail, the name and meaning, the **Say it as** input (Save), **Swap name** and
    **Remake photo** (name slides), and Remake photo only for the hook and closing slides;
  - the caption textarea with Save and Rewrite;
  - the Facebook panel slot (Task 7);
  - **Delete** with a confirm dialog, hidden once posted or scheduled.
- **Settings > Reels panel:**
  - "ElevenLabs voice ID", an input validated by `^[A-Za-z0-9]{10,40}$`, with a link to
    https://elevenlabs.io/app/voice-library;
  - **Play sample**: plays the signed `voice_sample_path` when `voice_sample_voice_id === saved id`, else shows
    "Your PC is making a sample… (it needs the worker running)";
  - the note "Your ElevenLabs key goes in worker.env on your PC, never here.".

- [ ] **Step 1: Write the failing tests** for the listed tests:
  - the nav list and 5 tabs;
  - the 3 new skeletons render;
  - the signed-url bucket default;
  - **form:** Generate is disabled offline or with no voice; the topic switch sends `letter` or `nameTheme`;
  - **detail:** the progress text from rows; Try again calls the action; the video src comes from the signed URL;
    Say it as validates; Delete is hidden when scheduled;
  - **settings:** voice ID validation, the save sends `elevenlabs_voice_id`, and the 026-missing note.
- [ ] **Step 2:** run them and check they fail.
- [ ] **Step 3:** implement, following the posts pages, `post-detail.tsx` and `facebook-panel.tsx` patterns.
- [ ] **Step 4:** run `npm test`, `npx tsc --noEmit` and `npm run lint`. All pass.
- [ ] **Step 5:** commit `feat(name-reels): Reels pages, phone tab, live progress and preview, Settings > Reels voice`.

---

### Task 7: Facebook: Post now and Schedule for reels

**Files:**
- Modify `lib/facebook/graph.ts`: add `startReel`, `uploadReelFromUrl` and `finishReel` to `graphClient`, and the
  `GraphClient` type.
- Create:
  - `lib/facebook/publish-reel.ts`;
  - `components/name-reels/reel-facebook-panel.tsx`;
  - the `publishReelAction` and `cancelReelScheduleAction` actions in `lib/actions/name-reels.ts`.
- Tests: `tests/facebook-reels.test.ts` (graph with a fake fetch), `tests/publish-reel.test.ts` (fakeSupabase plus a
  fake graph), `tests/reel-facebook-panel.test.tsx`.

**Interfaces:**
```ts
// graph.ts (inside graphClient; uses fetchImpl, access_token + appsecret_proof as call() does)
startReel(): Promise<{ videoId: string; uploadUrl: string }>                         // POST /{page}/video_reels upload_phase=start
uploadReelFromUrl(videoId: string, fileUrl: string): Promise<void>                   // POST https://rupload.facebook.com/video-upload/v26.0/{videoId}, headers: Authorization: OAuth <token>, file_url: <url>; expects {success:true}
finishReel(o: { videoId: string; description: string; scheduledAt?: Date }): Promise<void> // POST /{page}/video_reels upload_phase=finish, video_id, description, video_state=PUBLISHED | SCHEDULED (+ scheduled_publish_time = unix s)
deleteVideo(videoId: string): Promise<void>                                            // DELETE /{videoId} (cancel a scheduled reel)
// publish-reel.ts
export async function publishReel(sb: SupabaseClient, reelId: string, input: { caption: string; scheduledAt?: string | null; retryUnsure?: boolean }): Promise<PublishResult>
```
- **`publishReel` mirrors `publishPost`:**
  - validate the time with `scheduleProblem`; need `status = 'ready'` and `video_path`;
  - lock with a conditional `fb_state` update to `publishing`;
  - a signed URL from `name-reels` (TTL 3600);
  - start → upload → finish;
  - save `fb_video_id`, `fb_permalink = https://www.facebook.com/reel/<videoId>`, `fb_state` published or
    scheduled, `fb_scheduled_for`, `fb_attempt_at`, `fb_error = null`;
  - a network error at finish gives `unsure`, and other errors give `failed` with `explain(e)`;
  - save the caption first if it changed.
- **If Facebook refuses `SCHEDULED`:** the panel shows Facebook's message unchanged. The owner's first real
  schedule is the live check (spec). No agent calls the real Page.
- **Panel:** Post now / Schedule (the `datetime-local` picker, min/max from `scheduleBounds`, default
  `defaultScheduleTime`) / Cancel schedule / Retry when unsure. The same texts and patterns as `FacebookPanel`.

- [ ] **Step 1: Write the failing tests:**
  - **graph:** the exact form fields and URLs for start, finish published, finish scheduled (unix seconds) and
    delete; the upload headers `file_url` and `Authorization: OAuth`; `FacebookError` mapping on an error JSON.
  - **publishReel:**
    - refused when not ready;
    - the lock prevents a double publish;
    - success saves every fb column (published and scheduled);
    - a network error at finish gives unsure;
    - the caption is saved first;
    - too soon and too late are refused with the same texts as posts.
  - **panel:** the buttons per state, and the schedule bounds.
- [ ] **Step 2:** run them and check they fail.
- [ ] **Step 3:** implement and put the panel into `reel-detail.tsx`.
- [ ] **Step 4:** run `npm test`, `npx tsc --noEmit` and `npm run lint`. All pass.
- [ ] **Step 5:** commit `feat(name-reels): post reels now or schedule them on Facebook`.

---

### Task 8: Docs

**Files:**
- `docs/SETUP.md`: a new section "Name Reels (2026-12-06)";
- `README.md` (the feature list);
- `worker/README.md` (2.12.0, reel steps, ELEVENLABS_API_KEY, the request budget);
- `docs/PACKS.md` (the `reels` block).

**The go-live steps in SETUP:**
1. Push. Vercel deploys.
2. ElevenLabs: a paid plan (Starter or above). Make an API key, then in `worker/worker.env` add
   `ELEVENLABS_API_KEY=...`.
3. Stop the worker (Task Scheduler, End).
4. Supabase SQL Editor: run `026_name_reels.sql`.
5. Start the worker (Run). `worker.log` says 2.12.0.
6. ComfyUI: the ACE-Step 1.5 files (names listed) must be in its models folder.
7. Settings > Reels: paste the voice ID, Save, then Play sample.
8. Reels > New reel.

**Cautions:**
- Re-running 025 after 026 turns reels off until 026 is run again.
- Never re-run 020 or 022.
- Costs: about 400 ElevenLabs credits per reel; the Claude name check is a few cents.
- The Facebook limit is 30 reels a day.
- The storage copy is removed 2 days after posting; the PC copy stays in `Pictures\Unique Names\Reels`.

- [ ] **Step 1:** write the docs, plain and short.
- [ ] **Step 2:** grep that every file or column name in the docs exists. Run `npm test` (the docs tests, if any).
- [ ] **Step 3:** commit `docs(name-reels): setup, go-live and costs`.
