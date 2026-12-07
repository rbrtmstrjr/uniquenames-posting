# Card worker (runs on the owner's PC)

Takes queued cards from Supabase one at a time, makes the text-free photo in ComfyUI Desktop
(Z-Image Turbo), stamps the exact name, meaning and handle with Pillow, uploads both to the
private `cards` bucket, and keeps a backup copy in `OneDrive\Pictures\Unique Names\<date> <Boy|Girl>\`.
Sends a heartbeat once a minute (and within seconds when ComfyUI opens or closes or the PC starts or stops working) so
the website can show "PC ready / ComfyUI closed / PC offline" (offline = no heartbeat for 3 minutes).

## Requests to Supabase (2.8.0)

Every request is a line in the project's logs (Free plan: 1 GB a month), so the worker keeps them few:
- **One request per poll**: `claim_next_job(p_comfy_ok, p_music, p_requeue)` (migration `020_one_claim.sql`) answers
  `{kind: card, job}` or the Autopilot flag (restamps only while ComfyUI is closed). Since 2.11.0 the worker always
  claims through `claim_next_job` (migration `025_remove_reels.sql` redefines it; it needs 022 first). Since 2.12.0 it also
  hands out one Name Reel step when no card is waiting (migration `026_name_reels.sql`; see "Name Reels" below).
- **Stuck claims** (`requeue_stuck_cards`) are recovered on one poll a minute (`p_requeue`),
  not on every poll.
- **Idle poll**: every `POLL_SECONDS` (3 s) while there is work; after a minute without a job, every 15 s (a new job
  starts within ~15 s; back to 3 s at once after any job). With several pages, each page has its own idle poll.
- **Heartbeat** (`worker_status`): a local look every 5 s (ComfyUI asked on the PC, no request); written once a minute,
  at once when ComfyUI opens or closes, and when the PC starts or stops working once the next look agrees (the moment
  between two jobs is never sent as idle). `HEARTBEAT_SECONDS` in `worker.env` is not used any more.
- `python test_request_budget.py report` counts the requests of 2.7.2 and 2.8.0 with a fake Supabase: an idle day
  63,360 → 7,200, a busy hour of non-stop cards 1,104 → 780.

- Setup: copy `worker.env.example` to `worker.env`, fill in the Supabase URL and service-role key.
- Run once by hand: `python main.py`. Autostart at login: `powershell -ExecutionPolicy Bypass -File install-autostart.ps1`.
- Tests: `python -m unittest -v` (no ComfyUI needed; the first run downloads the catalog fonts once into `worker/fonts/`).
- Runs from the repo checkout: the fonts catalog (`../lib/fonts/catalog.json`) and layout constants (`../lib/text/layout.json`) are read from the repo at import, so the worker must run from the checkout; copy the whole repo (not just `worker/`) if it ever moves.
- After upgrading, restart the worker (Task Scheduler: end + run "Unique Names card worker", or reboot) so it loads the new text settings and downloads fonts into `worker/fonts/` (git-ignored). Fonts are cached there and fall back to Poppins.
- At startup it fetches Poppins (required) and prefetches the other catalog fonts (best effort, 15 s timeout each); a font that failed is not retried for 10 minutes.
- Text settings (fonts, sizes, position) come from the `settings` row; a post's own fonts (migration 003: `claim_next_card` returns them as `fonts`) win over the settings fonts, per font, when set. The rules and the font list live in `../lib/text/layout.json` and `../lib/fonts/catalog.json`, shared with the website's Settings preview. Fonts download on first use from github.com/google/fonts; if one can't be fetched the card is stamped in Poppins.
- Needs: Python 3.12 + Pillow, ComfyUI Desktop with `z_image_turbo_bf16`, `qwen_3_4b_fp8_mixed` (fast fp8 text encoder, run with
  `fp8_e4m3fn` weights; if the file is missing the worker falls back to `qwen_3_4b` + default weights), `ae`.
  numpy is needed too (the photo look below).
- Photo look (2.7.2, `photo_look.py`): every NEW card photo (post and closing cards) gets a light
  Camera Raw-style finish right after Z-Image, before it is stored and stamped: vibrance +20 (muted colours lifted,
  greys stay neutral, skin tones protected) and texture +15 (mid-detail like knits and wood grain, luminance only, no
  halos). Restamps reuse the stored photo, so it is never applied twice. About 0.3 s a square photo.
  Tune with `PHOTO_VIBRANCE` / `PHOTO_TEXTURE` (0-100, 0 = off) in `worker.env`, or per page in `pages/<id>.env`
  (wins over `worker.env`); the log says `photo look: vibrance +20, texture +15` at start.

## Name Reels (2.12.0)

The worker also makes Name Reels (the Reels page). Each reel is made one step at a time: the voice (ElevenLabs), the photos
and the music (ComfyUI, ACE-Step 1.5), then the video (ffmpeg). The finished MP4 is uploaded to the private `name-reels`
bucket and also kept in `OneDrive\Pictures\Unique Names\Reels\`.
- **Key**: `ELEVENLABS_API_KEY` in `worker.env` (a pages file can set its own). Never printed, never in the website. Empty
  means a voice step stops with "ElevenLabs key missing".
- **Files**: `name_reels.py` (the steps), `reel_voice.py`, `reel_music.py`, `reel_video.py`, `reel_mix.py`. Music needs these
  ComfyUI files: `acestep_v1.5_turbo.safetensors`, `qwen_0.6b_ace15.safetensors`, `qwen_1.7b_ace15.safetensors`,
  `ace_1.5_vae.safetensors`.
- **Claiming**: the same single poll, `claim_next_job` (migration `026_name_reels.sql` redefines it; it needs 025 first). It
  hands out cards first, then one reel step. A reel never delays a card. `requeue_stuck_name_reels()` runs with
  `requeue_stuck_cards()` on the once-a-minute poll. The poll is unchanged: still one claim per poll. The
  cleanup adds at most one request an hour (24 a day).
- **Cleanup** (at most once an hour): 2 days after a reel is posted (or after its scheduled time) its video, music, voice and
  photos (except the hook photo) are removed from the bucket. The PC copy stays.
- **Sample reel** (nothing is posted, the database is only read):
  `python reel_look_test.py --env worker.env --voice <voice ID>` (also `--gender girl|boy`, `--letter S`, `--names 8`).
  The MP4 lands in `OneDrive\Pictures\Unique Names\Reels`.
- Tests: `python -m unittest -v` as before.

## Several pages (2.7.0)

One worker (one ComfyUI) can serve several pages, each its own Supabase project (e.g. Unique Names + Name Nest).
With only `worker.env` nothing changes: that is the Unique Names page, same folders, same log lines.

**Add a page**
1. Make the page's Supabase project and run `supabase/schema.sql` (+ migrations) there; copy its URL and service-role key.
2. Copy `pages/example.env.example` to `pages/<id>.env` (e.g. `pages/name-nest.env`, git-ignored) and fill in `PAGE_ID`,
   `PAGE_LABEL`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`; optionally `OUTPUT_ROOT` (default
   `OneDrive\Pictures\<PAGE_LABEL>`). See `pages/README.md`.
3. Restart the worker (Task Scheduler: end + run "Unique Names card worker"). The top of `worker.log` lists every page
   it serves (`[name-nest] Name Nest -> https://… , cards in …`) and any pages file it skipped, with the reason.
4. Open the page's website: its PC status turns "ready" within 15 s (each project gets its own `worker_status` heartbeat).
   While the PC works for another page, the status reads "PC busy with your other page" (2.7.1; the job waits its turn).

**Rules**
- `worker.env` is the `unique-names` page unless a pages file has the same `PAGE_ID` or the same `SUPABASE_URL` (then
  the pages file wins: a project is never served twice). ComfyUI, poll, heartbeat and timeout settings come from
  `worker.env` only. A pages file with a missing key, a bad id, or an id/project already used is skipped.
- Turns: round-robin, one job at a time. Each turn runs one job (a card) from the next page
  that has one, so a busy page can't starve a quiet one.
- A page whose project can't be reached is skipped and retried after 3 s, 6 s, 12 s … up to 5 minutes; the others go on.
- Per page: its own heartbeat thread, log prefix (`[name-nest] …`, only with two or more pages), PC folders, cache
  (`cache/<id>/`; Unique Names keeps `cache/`) and ComfyUI names (`<id>/raw`, client id `<id>-worker`; Unique Names keeps `unique-names/…`).
  The handle/watermark, fonts and text layout come from each project's `settings` row, as before.
