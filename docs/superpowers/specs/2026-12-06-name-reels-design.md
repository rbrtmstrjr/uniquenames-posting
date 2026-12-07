# Name Reels: slideshow reels with narration and music (2026-12-06)

## Goal
The app makes Facebook Reels as well as image posts. A reel is a 9:16 slideshow of baby names: one new photo per
name, with the name and meaning on screen. ElevenLabs reads each name and its meaning, music made on the PC plays
underneath, and smooth effects run between slides. Reels have their own name list, separate from image posts. Reels
are posted to the Page or scheduled from the app.

Owner decisions (2026-12-06):
- **Posting:** Post now or Schedule from the app, like image posts. Autopilot making reels is phase 2, in its own
  spec.
- **Names:** reels keep their own list. A name is never used in two reels. A name already used in an image post may
  still go in a reel, and image posts ignore reels.
- **Music:** made on the PC: ACE-Step in ComfyUI, a new instrumental per reel, free, with no copyright claims.
- **Narration:** a hook, then each name with its meaning, then a follow line. 8 names, about 35–45 seconds.
  - **Update 2026-12-07 (owner):** 15 to 30 names per reel, set in Settings > Reels (or Random: each reel picks 15 to 30;
    migration 027). A name slide now says just the name and shows its meaning on screen, so 30 names stay under 85 s;
    a name slide shows at least 3 s (2.4 s at 30 names). This replaces the 8 names and the "It means" line below.
- **Voice:** ElevenLabs. The design was approved ("Looks good").

This is a new feature. It shares nothing in the database with the Reels removed on 2026-12-06 (025), and its names
are chosen so that re-running 025 can never touch it (see Database).

## The reel
- **Video:** MP4 at 1080×1920, 30 fps, H.264 video and AAC audio. Most reels run 35–45 s. Never over 85 s, because
  Facebook's limit is 90 s.
- **Slides, in order:**
  1. **Hook** (about 3 s): a photo with a big title, the same text style as the post front card.
     - A letter reel: "Unique baby girl names that start with S".
     - A theme reel: "Baby boy names that mean light".
     - The voice reads the title.
  2. **8 name slides** (about 4 s each):
     - a new 9:16 photo;
     - the name, big, in the title font from Settings;
     - the meaning below it, in the meaning font;
     - the @handle.
     - The voice says "{Name}. It means {meaning}." The meaning is the library's meaning text.
  3. **Closing slide** (about 3 s): a photo and a follow line from the pack, picked at random from a short list,
     such as "Follow for more baby names". The voice reads it.
- **Timing:** each slide lasts as long as its voice line plus 0.6 s. The hook has 0.3 s of music first.
- **Safe zone:** the text stays inside the area Facebook leaves clear: not in the top 12%, the bottom 25% or the
  right 12%. The name and meaning sit near the top, between 14% and 33% of the height, with the @handle just
  under them, and the photos ask for the child in the lower half (owner, 2026-12-07: the text must not cover the
  child).
  - **Update 2026-12-07 (owner's reference):** bigger text, between 13% and 37% of the height. A name slide shows
    each word of the name on its own row ("MATTHEW" over "CALEB", 1.5x the saved name size, one size for both
    rows) over its meaning (1.2x the meaning size, letter-spaced, weight 600 so it reads over a moving photo). The
    hook is a big line over a small one ("BIBLICAL" over "names for your baby boy"; 1.6x, one row down to 60% of
    that before it wraps); the closing slide is "Want more baby names?" (as written, not in capitals, 1.15x, up to
    2 rows) over "Please follow us.". The small lines are the meaning font, bold, 1.35x the meaning size. The app
    stores the two lines in the hook and closing slides' name and meaning (packs: hookLines, follows); the voice
    says them as one line. Reels made before this keep their one-block hook title and follow line.
- **Effects:**
  - Every photo slowly zooms in or out, alternating, smooth to the sub-pixel (the method the old reels measured
    against ffmpeg zoompan).
  - The name rises and fades in over 0.35 s as its line starts, and the meaning fades in 0.3 s later.
  - Transitions last 0.4 s and take turns: soft crossfade, swipe up, zoom-through.
  - A soft whoosh plays at each transition. It is made with ffmpeg from noise, so there's nothing to license.
  - No flashes and no shaking.
- **Sound:**
  - The voice is resampled to 48 kHz.
  - The music plays under it at about 18% volume and dips about 9 dB while the voice speaks. It runs 2 s past the
    last line and fades out.
  - The final mix is set to -14 LUFS, true peak -1.5 dB.

## Photos
- Each reel has 10 new 9:16 photos (hook, 8 names, closing). ComfyUI and Z-Image make them at 1088×1920, using the
  same photoshoot theme, child age and gender prompts as the post cards. They are fitted to 1080×1920.
- Post cards are never reused, and reel photos never show up on posts.
- No automatic photo check in version 1. On posts, that check belongs to Autopilot, so for reels it comes with
  phase 2. The owner looks at the preview and uses **Remake photo**.
- The reel's photoshoot theme is picked as on Today. Picking a theme for a reel does not change the post theme
  order.

## Names: the reel list
- A name is in the reel list when:
  - it has never been in a reel;
  - its status is `available` or `used`. Names used in image posts count;
  - `skip`, `pending` and `reserved` names are left out.
- The list follows the reel's gender and style. A letter reel also matches the first letter; a theme reel matches the
  theme. The US common/modern check (`usGateOn`) applies, as for posts.
- The names are picked with Autopilot's name step: library names first, then AI suggestions while short (the same
  suggestion code and US check), all checked by the Claude name judge. A reel never skips a name, because its judge
  verdicts are not saved. New names are saved to the library as `available`, so posts can use them too, and the reel
  takes them.
- The best names go first, using the same ranking as the post front card's three best names.
- Deleting a reel that hasn't been posted frees its names for other reels. Once posted, they stay used.
- Style: Single by default. Two-word is allowed. Its line is "{First Middle}. It means {meaning}.".

## The app
- **Navigation:** a **Reels** tab returns at `/reels`, on phones too, so phones have 5 tabs again.
- **`/reels`:** the list of reels, newest first, with a thumbnail and status (making, ready, scheduled, posted, needs
  attention), and a **New reel** button.
- **`/reels/new`:** Boy/Girl, Single/Two-word (Single by default), Letter or Theme, photoshoot theme and child age,
  then **Generate**. Generate saves the reel with its 8 names and opens its page. The PC starts at once, and names
  can still be swapped there.
- **`/reels/[id]`:**
  - live progress: photos, voice, music, video;
  - a preview player (a signed URL from storage).
  - **Slides:** each slide shows its name and meaning and has:
    - **Swap name:** the next name from the reel list;
    - **Remake photo**;
    - **Say it as:** a respelling ElevenLabs reads instead of the name, for example "Ah-NAY-lee". Only the spoken
      text changes; the screen still shows the real name.
    - Any of these redoes only that slide's photo or voice line, then rebuilds the video.
  - **Caption:** the AI writes a mom-to-mom caption with hashtags from the pool, the same caption code as posts and
    its own recent-reels history. It can be edited and rewritten.
  - **Post now** or **Schedule**, with the date and time picker and suggested times used for posts.
  - **Delete** (it frees the names if the reel isn't posted).
- **Settings > Reels:**
  - **ElevenLabs voice ID:** a text field with a link to the ElevenLabs voice library.
  - **Play sample:** the PC makes a short sample in that voice and the page plays it.
  - The ElevenLabs key is never in the website. It lives in `worker.env` on the PC.

## The PC worker (2.12.0)
- **Jobs:** cards always come first. `claim_next_job` hands out a reel step only when no card job is waiting, so
  Today and Autopilot posts are never delayed. It keeps the same arguments and return shape plus a `reel` kind. The
  Autopilot flag is unchanged.
- **Steps per reel**, one step per claim, each saved with a version guard (as cards):
  1. **voice:** each line through ElevenLabs, first so ElevenLabs problems show at once and the music length is
     known. A line is voiced again only when its text or the voice changes;
  2. **photos:** one per claim, through ComfyUI;
  3. **music:** ACE-Step 1.5 through ComfyUI. This brings back `ace_step_graph` from git history (6b6ce4c
     `worker/music.py`);
  4. **render:** Pillow draws the frames and ffmpeg (imageio-ffmpeg) encodes them. The sub-pixel zoom and the audio
     mix are adapted from git history (`reel_frames.py`, `reel_audio.py`), much simplified;
  5. **upload:** the MP4 goes to the private storage bucket `name-reels`, and a full copy is saved to
     `Pictures\Unique Names\Reels\<date> <title>.mp4`.
- **ElevenLabs:**
  - `POST /v1/text-to-speech/{voice_id}` with model `eleven_v4` (Eleven v4; owner's choice 2026-12-07), through `xi-api-key` from
    `ELEVENLABS_API_KEY` in `worker.env`.
  - Each line is about 30–45 characters, about 400 per reel.
  - **Errors:** a bad key (401) or no credits (quota) puts the reel in **needs attention** with a plain message,
    e.g. "ElevenLabs: out of credits". It has a **Try again** button.
- **Time:** about 6–8 minutes per reel on this PC (10 photos at about 20 s each, music about 1 min, render 1–2 min).
- **Errors:**
  - Each step gets 3 tries. A failure clears the claim and keeps the reel making; the third sets needs attention.
  - A missing ACE-Step model gives "Music model missing (see SETUP)".
  - With ComfyUI offline, the step waits, like cards.
  - A reel over 85 s fails with a message to drop a name.
  - Nothing is ever posted from a failed reel.

## Facebook
- **Reels Publishing API:**
  1. `POST /{page-id}/video_reels upload_phase=start` returns the video id and upload URL;
  2. `rupload.facebook.com` with the `file_url` header set to a signed storage URL;
  3. `upload_phase=finish` with the caption as `description`, and `video_state=PUBLISHED` or `SCHEDULED` with
     `scheduled_publish_time`.
- The same Page token and permissions as the photo posts.
- Facebook's limit is 30 API reels in 24 hours, far above what the page needs.
- **Scheduling:** Facebook's documentation lists `SCHEDULED`. The Facebook task checks it once on the real Page. If
  Facebook refuses it, version 1 ships **Post now** only, the owner is told, and scheduling moves to phase 2.
- **After posting:** the reel stores the Facebook video id and shows Scheduled or Posted, with a link.
- **Storage:** the MP4 in `name-reels` is deleted 2 days after it's posted, to stay within the Free plan. The PC
  copy stays.

## Database (migration 026)
- **New tables:** `name_reels` (one row per reel) and `name_reel_slides` (one row per slide: kind, name_id, spoken
  text, photo path, voice path and duration, step states), with RLS `owner_all` and realtime, like posts and cards.
- **`names.name_reel_id`:** a new column referencing `name_reels`, `on delete set null`. A null value means the
  name is in the reel list.
- **`settings.elevenlabs_voice_id`:** a new text column, null by default.
- **`claim_next_job`:** redefined with the card branch byte-identical to 025's, and a reel branch after it.
- **Storage:** the bucket `name-reels`, with policies named `name_reels_*`.
- **Naming:** no new object uses a name that 025 drops. Re-running 025 after 026 would put back the card-only
  `claim_next_job`, which stops reels until 026 is run again. The docs say so.
- `schema.sql` is updated, and the parity tests apply 026.

## Packs
- **Unique Names and Name Nest** each get: the hook templates (letter and theme), the name line template, the follow
  lines, and the reel caption wording.
- Only Unique Names is live. Name Nest's snapshot changes only by the new reel texts.

## Cost
- **ElevenLabs:** about 400 credits per reel. The Starter plan ($6 a month, 30,000 credits) covers about 70 reels a
  month.
- **Captions and name suggestions:** a few cents per reel (Claude or Gemini, as now).
- **Music and photos:** free on the PC.

## Build order
1. **Look test first:**
   - a worker script renders one sample reel from 8 library names, with the real ElevenLabs voice and ACE-Step
     music, to `Pictures\Unique Names\Reels\look-test.mp4`;
   - it checks the ACE-Step model files are on the PC;
   - the owner approves the look, voice and music before the rest is built.
2. Database 026.
3. The worker steps.
4. The app pages and Settings.
5. Facebook posting, including the scheduling check.
6. Docs.

## Testing
- **TypeScript:**
  - the reel list rules (never in a reel, names used in posts allowed, skip/pending/reserved out, letter and theme,
    US check, AI fill saved as `available`), and ranking;
  - the slide plan and spoken text (the "say it as" text is spoken, the real name is shown);
  - captions; the reel actions (generate, swap, remake, re-voice, delete frees names), and that no action
    writes `names.status`;
  - the Facebook reels client with a fake fetch: start, upload by URL, finish, published and scheduled, errors;
  - the pages (progress, player, slide buttons, Post now and Schedule);
  - the nav: 5 phone tabs.
- **SQL (PGlite):**
  - 026 creates the tables, column, bucket and policies;
  - `claim_next_job` returns cards before reel steps;
  - the card branch is the same as 025's;
  - re-running 026 is safe;
  - re-running 025 leaves the reel tables alone;
  - `schema.sql` parity.
- **Worker (unittest):**
  - the ElevenLabs client with fake HTTP: request shape, and 401 and quota become needs attention;
  - the line cache (voiced again only on a change);
  - the timing plan;
  - the frames: size, safe zone, text in and out;
  - the transitions take turns;
  - the audio mix and render commands;
  - the step flow and version guards;
  - cards before reels;
  - the 85 s guard.
- **Final:** `next build` and the full suites.
