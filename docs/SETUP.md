# Setup (about 15 minutes)

You only do this once. Follow the numbers in order.

## 1. Supabase (database, images, login)
1. Go to https://supabase.com and click **New project**. Name: `unique-names`. Region: Southeast Asia (Singapore). Save the database password somewhere safe. Then set `regions` in `vercel.json` to the Vercel region in the same city (Singapore = `sin1`, Sydney = `syd1`) so server pages sit next to the database.
2. Left menu, **SQL Editor**, **New query**. Paste everything from `supabase/schema.sql` and click **Run**. It should say "Success".
   - It is safe to run this file again later (for example after an update).
3. **Authentication > Sign In / Providers > Email**: keep Email on and turn **off** "Allow new users to sign up". Save.
4. **Authentication > Users > Add user > Create new user**: type your email and a strong password, and tick "Auto confirm". This is your login.
5. **Project Settings > API Keys**: copy three things: the **Project URL**, the **anon / publishable** key, and the **service_role / secret** key.

## 2. Keys on your PC
Create these files (copy the matching `.example` file where there is one):
- `.env.local` (the website, for testing on your PC):
  - `NEXT_PUBLIC_SUPABASE_URL`
  - `NEXT_PUBLIC_SUPABASE_ANON_KEY`
  - `ADMIN_EMAIL` (your login email; the site rejects any other account)
  - `GEMINI_API_KEY` (from https://aistudio.google.com/apikey; writes captions and name/theme suggestions)
- `.env.import` (one-time import): `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`
- `worker/worker.env` (the card worker): `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`

The service_role key goes only in the last two files. Both are git-ignored. **Never put it in Vercel.**
`GEMINI_API_KEY` is a server-only secret: never name it `NEXT_PUBLIC_...`, or it would be sent to the browser. Without it the site still works; captions just use your settings template and the AI suggest buttons are unavailable.

## 3. Import and start the worker
1. Run `npm run import`. It loads 212 names, 60 themes and the 2026-10-04 post.
2. Run `cd worker` then `powershell -ExecutionPolicy Bypass -File install-autostart.ps1`. The worker starts now and at every login.
3. Open ComfyUI Desktop when you want cards made. If it is closed, new cards simply wait in line (amber "ComfyUI closed" dot) and start by themselves as soon as you open it. Editing a card's text still works without ComfyUI.

Your pictures are also backed up on the PC in `OneDrive\Pictures\Unique Names`, in folders named like `2026-10-04 Girl Two-word` (date, Boy or Girl, Two-word or Single).

## 4. Vercel (so you can use it on your phone)
1. Push this folder to a new private GitHub repo.
2. vercel.com > Add New > Project > import the repo (Framework: Next.js, root: the repo root).
3. Environment Variables, add exactly these four, then **Deploy**:
   - `NEXT_PUBLIC_SUPABASE_URL`
   - `NEXT_PUBLIC_SUPABASE_ANON_KEY`
   - `ADMIN_EMAIL` (your login email)
   - `GEMINI_API_KEY`: tick **Sensitive**, environments **Production** and **Preview**
4. Open the site on your phone, then Share > **Add to Home Screen** for an app-like icon.

## Daily use
1. Today: choose Boy or Girl and a style, then **Generate post**. Watch the cards appear.
2. Posts: open the post, pick the cards and put them in order.
3. **Save to phone**. On phones this saves at most 10 pictures per tap (an Android limit), so a 13-card post is "Save 1-10" then "Save 11-13". The cards are prepared first ("Preparing n/N...").
4. **Copy caption**, post on Facebook, then **Mark posted**.

## Upgrading to v2 (existing install)
Do these in order:
1. Supabase **SQL Editor**: paste and run `supabase/migrations/002_v2.sql` (safe to run again).
2. Vercel > Settings > Environment Variables: add `GEMINI_API_KEY` (Sensitive, Production and Preview).
3. Push to GitHub so Vercel redeploys (or press Redeploy, so the new variable is picked up).
4. Restart the worker: Task Scheduler, end then run **Unique Names card worker** (or reboot the PC). It loads the new text settings and downloads the fonts into `worker/fonts/` (git-ignored).
5. Fonts per post: in the SQL Editor run `supabase/migrations/003_post_fonts.sql` (safe to run again), then restart the worker once more. Until then posts use the last-used fonts from settings, and changing a post's fonts in Re-stamp asks you to run it.
6. Child age per post: in the SQL Editor run `supabase/migrations/004_subject_age.sql` (safe to run again; no worker restart needed). Until then Today's age choice still shapes the photos (it is baked into each card's prompt), but it is not saved on the post, so **Add a card** on such a post shows the original one-baby look instead of following the post's age.

## Unique captions and rotating hashtags (existing install)
1. Supabase **SQL Editor**: paste and run `supabase/migrations/009_captions.sql` (safe to run again; no worker restart needed). It moves your old Hashtags field into the new pool, minus #fyp / #follower / #highlights.
2. Push to GitHub so Vercel redeploys the website. Until step 1 runs, posts still get varied captions and rotating tags (from your old field), but nothing is remembered on the post.
3. **Settings > Caption**: check the **Always** tags (on every post, up to 2) and the **Pool** (one rotated into each post). Each post gets at most 4 hashtags and never the exact set of the last 10 posts.

## Closing card (existing install)
Every new post ends with one extra picture from the same photoshoot that says "Follow for more / baby name ideas." (or another message from your list) instead of a name. It is not one of the 9–13 name cards and the caption never mentions it.
1. Supabase **SQL Editor**: paste and run `supabase/migrations/010_cta_card.sql` (safe to run again). Until it runs, posts are made exactly as before, without a closing card.
2. Restart the worker (Task Scheduler: **End** then **Run** "Unique Names card worker"). The new worker (2.3.0) stamps the message on its own lines; an older one would stamp it like a name with an empty meaning.
3. Push to GitHub so Vercel redeploys the website.
4. **Settings > Closing card**: switch it on or off and edit the messages, one per line (`/` = a line break, up to 3 lines; `{gender}` becomes boy or girl). Each post gets the message used longest ago, never the same as the post before.
5. On a post the closing card has a **Closing card** badge and is always saved last (you can still unselect it). Open it to change its message (Save text re-stamps the photo) or make a new picture. Posts without one show **Add closing card**.

## Posts by letter (existing install)
A normal post (same 9–13 cards, theme, child age, fonts, caption, closing card) where every name starts with one letter you pick, like 12 girl names starting with K. For two-word names the first name starts with the letter.
1. Supabase **SQL Editor**: paste and run `supabase/migrations/013_letter_posts.sql` (safe to run again; no worker restart needed). It only stores the post's letter for its **Letter K** label: before it runs, posts by letter are still made, just without the label.
2. Push to GitHub so Vercel redeploys the website.
3. **Today > Post type > By letter**: pick Boy or Girl, the name style, child age, theme, fonts and number of cards as usual, then tap a letter. Each letter shows how many available names of that gender and style start with it: green = enough for the cards you chose, amber = too few.
4. Amber letter: **Need N more K names** > **Suggest with AI**. Gemini suggests a few more real, uncommon names than you need (with their meanings). Tick the ones you like and press **Add**: they become available names straight away (check each name and meaning first; rare letters like Q, U, X, Y are where AI ideas are weakest).
5. Press **Generate K post**. The names are picked the usual way among that letter's names. The caption says the names start with K and carries `#namesstartingwithk` among its tags; **Rewrite caption** keeps that. **Add card** on the post picks another K name (when none is left, add more with Suggest with AI). Posts and Today show **Letter K** on the post.
6. The old **A–Z series** (two posts, one name per letter) is no longer made from Today. Series posts you already made keep their **A–Z Part 1 / Part 2** label; `011_az_series.sql` can stay in the database.

## Use Claude instead of Gemini (optional)
Captions, the name/theme/letter suggestions and Autopilot can be written by Anthropic Claude instead of Gemini. With `AI_PROVIDER=claude` the app never calls Gemini. Keep `GEMINI_API_KEY` set only so you can switch back to Gemini.
1. Create a key at https://platform.claude.com (Settings > API keys) and add prepaid credits (Billing).
2. `.env.local` on your PC: add `ANTHROPIC_API_KEY=...` and `AI_PROVIDER=claude`. Captions and suggestions use Claude Haiku, initials names use Claude Sonnet, and the Autopilot judge uses Claude Opus.
3. Vercel > Settings > Environment Variables: add `ANTHROPIC_API_KEY` (tick **Sensitive**, Production and Preview), `AI_PROVIDER` = `claude`. Redeploy.

`ANTHROPIC_API_KEY` is a server-only secret like the Gemini key: never name it `NEXT_PUBLIC_...`. To go back to Gemini, remove `AI_PROVIDER` (or set it to `gemini`) and redeploy. When the Claude balance is empty, the AI buttons say "Your Claude credits have run out".

## Pick a card's name from the Names page (existing install)
The card dialog on a post has two tabs above the name ideas: **My names** (your unused names from the Names page that fit the post: same boy / girl, same name style, the post's letter on a post by letter; search by name or meaning, **Show more** for the next 20) and **AI ideas** (as before). Tap a name, then **Save text** (keeps the photo, re-stamps the text) or **New picture**: the name is taken for this post and the card's old name goes back to the Names page as available.
1. Supabase **SQL Editor**: paste and run `supabase/migrations/016_swap_card_name.sql` (safe to run again; no worker restart needed). Until it runs, the swap still works, in a few separate steps instead of one safe transaction.
2. Push to GitHub so Vercel redeploys the website.

## Posts by initials (existing install)
Followers ask for names with two initials, like **A** and **R** (Arjay Royce). **Today > Post type > Initials** makes a normal post (same 9–13 cards, theme, child age, fonts, caption, closing card) of two-word names whose first name starts with the first initial and whose middle name starts with the second. Unlike other posts it MAY reuse names used before, but new names always come first, in this order: (1) your unused two-word names with those initials, (2) new AI names (one Claude Sonnet call, plus at most one quick rewrite of stiff meanings: about $0.01–0.02 and 5–10 s a plan; Gemini when AI_PROVIDER is not claude), (3) names used on earlier posts, the least recently used first, and only then (4) new AI names that are very common (on a page of unique names, such as Unique Names, common names are allowed now, the top 100 included; on other pages a top-100 name for either part is used only when nothing better is left; rare letters Q, U, X, Y, Z are exempt). Never pending or skipped names. A post never uses the same first or middle name twice (nor two forms of it, like Helen and Helena).
1. Supabase **SQL Editor**: paste and run `supabase/migrations/017_initials_posts.sql` (safe to run again; no worker restart needed). It stores the post's initials for its **A·R** label and adds the three functions that pick and reserve the names in one safe step. Before it runs, posts by initials are still made, from unused and new AI names only (no names used before), without the label.
2. Push to GitHub so Vercel redeploys the website.
3. **Today > Post type > Initials**: pick Boy or Girl, child age, theme, fonts and number of cards as usual, then tap the first name's letter and the middle name's letter (each tile shows how many unused names you have; green = enough for the post). A short preview shows where the names come from (like **3 unused · 7 new AI · 0 reused**) and lists them. **Shuffle** asks the AI for other new names; **Generate A·R post** makes it (it checks the names again at that moment, so a double press makes one post). If even the names used before run out, the preview says how many cards the post will have.
4. New AI names get a short natural meaning built only from the two names' standard meanings (like "an oarsman under god's protection"; when a part is one of your single names, your meaning is used). The preview shows both part meanings. They are saved to the Names page with the post, so they count as used next time. Check them on the post before you publish (the AI is weakest on rare letters like Q, X, U).
5. **Add card** on the post takes the next name in the same order. The card dialog's **My names** tab lists the two-word names with those initials, unused ones first, then the ones marked **used before**; **AI ideas** suggests names with the same initials. The caption says the names have the initials A & R (also after **Rewrite caption**). Posts and Today show **A·R** on the post.

## The names PDF to sell (existing install)
**Names > Export PDF** makes a lovely, password-protected PDF of all your approved names (available, in a post or used; never pending or skipped) to sell to your followers: a cover, a welcome page with tips for finding "the one", a contents page with page numbers, the names (Girl, then Boy for **Both**; single names, then combo names; grouped by meaning, A to Z, each with its meaning) and a thank-you page. Every download gets a NEW password, and the buyer's name or email is printed on every page (a footer and a soft diagonal mark).
1. Supabase **SQL Editor**: paste and run `supabase/migrations/018_names_pdf.sql` (safe to run again; no worker restart needed). It adds each name's meaning group and the **Past exports** log. Before it runs, Export PDF still works, but the names are sorted again for every PDF (slower) and the PDF is not logged, so copy its password when it shows.
2. Push to GitHub so Vercel redeploys the website.
3. **Names > Export PDF**: type the buyer's name or email, pick **Girl**, **Boy** or **Both** (the dialog shows how many single and combo names go in), then **Create PDF**. The first time, the AI sorts every name by what its meaning is about (Nature & Flowers, Light, Sun & Stars, Faith & Blessing, …), about 300 names per step with a progress bar. Each name is sorted once; new names are sorted at the next export. To move a name to another group, use the small select on its row on the Names page (**Not sorted** = the AI sorts it next time).
4. The PDF downloads and its password shows **once**, with a **Copy password** button. It is also kept in **Past exports** at the top of the Names page (**Show password**).

### Selling the names PDF
- Make a new PDF for every buyer: each one gets its own password and the buyer's name on every page.
- Send the file and the password in **two separate messages** (for example the PDF as an email or Messenger attachment, then the password in a second message once the payment is confirmed). Never put the password in the file name or next to the file.
- Tell the buyer: "Open the PDF and type this password." It opens in any PDF app on a phone or computer. Printing is allowed; copying text and editing are blocked.
- A buyer lost the password? Names > **Past exports** > find their name > **Show password** > copy and send it again.
- No PDF lock is perfect. The buyer's name on every page is what keeps people from sharing it.
- Unique Names PDFs are A4 size; Name Nest PDFs are US Letter.

### Selling it automatically (shop page + PayMongo)
Buyers can also pay by GCash / QR Ph on your own `/shop` page and download their PDF without you: see `docs/SHOP.md` (migration 019, PayMongo keys, webhook, **Orders** page).

## Fewer log lines (existing install)
The PC worker 2.8.0 sends far fewer requests to Supabase (the Free plan allows 1 GB of logs a month; the old worker used
about 5 million requests a month just waiting). Any order is safe; this one is the smoothest:
1. Supabase **SQL Editor**: paste and run `supabase/migrations/020_one_claim.sql` (safe to run again, but not after 025, see Reels removed; it needs 007 first). Run it in every page's project (Unique Names and Name Nest).
2. Restart the worker: Task Scheduler, **End** then **Run** "Unique Names card worker". `worker/worker.log` says "jobs are claimed with one request per poll (020 found)" (without step 1 it says "one request per poll is off …" and keeps working the old way).
3. Push to GitHub so Vercel redeploys the website (it now waits 3 minutes without a heartbeat before it says "PC offline", and checks the login without a request to Supabase Auth).

What changes for you: when the PC has had nothing to do for a minute, a new card starts within about 15 s (it used to be 3 s); after that the PC is back to fast polling. Turning the PC off shows "PC offline" after about 3 minutes (it was 45 s). `HEARTBEAT_SECONDS` in `worker/worker.env` is not used any more (you can leave it or delete it).

## Posting to Facebook (Post now / Schedule)
The post page can send the selected cards straight to your Facebook Page as one post, now or at a time you pick. It only
posts: no comments, likes or anything else. It uses Facebook's official Graph API, which Meta allows ("authorized
routes"); research: `reports/Facebook auto posting monetization risk.md`.

1. Supabase **SQL Editor**: paste and run `supabase/migrations/021_facebook_posting.sql` (safe to run again).
2. **Make the Meta app** at https://developers.facebook.com > My Apps > Create app:
   - Use case **"Manage everything on your Page"**, app type Business. You are the only user, so **no App Review** is needed.
   - Permissions: `pages_manage_posts`, `pages_read_engagement`, `pages_show_list`.
   - App settings > Basic: add an app icon, a **Privacy policy URL** and a **Data deletion instructions URL** (a simple page
     of your own is fine). Copy the **App secret**.
   - Turn on **Require App Secret** (App settings > Advanced).
   - Switch the app from Development to **Live**. Important: posts made while the app is in Development mode are visible
     only to you, not to your followers.
3. **Get a long-lived Page token**: Graph API Explorer > your app > "Get User Access Token" with the three permissions >
   Access Token Debugger > **Extend Access Token** (about 60 days) > in the Explorer, call `me/accounts` with that token:
   copy your Page's `id` and `access_token` (this Page token does not expire, but it stops working if you change your
   Facebook password or lose your role on the Page; then make a new one).
4. **Vercel** > Settings > Environment Variables (tick **Sensitive**, Production and Preview): `FACEBOOK_PAGE_ID`,
   `FACEBOOK_PAGE_TOKEN`, `FACEBOOK_APP_SECRET`. Redeploy.
5. Settings > **Facebook** > **Check connection**: it shows your Page's name.
6. **First test on a throwaway Page** (make a test Page, put its id + token in the variables, test, then switch back):
   post a 14-card album, schedule one more than a day ahead, and look at both from a logged-out browser.

How it behaves: **Post now** asks first, then posts the selected cards in your upload order (closing card last) with the
caption as it is in the box, and marks the post posted. **Schedule** picks a time 15 minutes to 29 days ahead (Manila);
Facebook holds the post, so your PC and the app can be off; **Cancel schedule** deletes it on Facebook. The app never
posts the same album twice: if Facebook doesn't answer while the post is being created, it says it is **unsure** and
waits for you to check your Page (and press **Retry anyway** only if the post isn't there). **Save to phone** and the zip
still work as before.

## Autopilot (Make 7 days)
The Autopilot page makes, checks and schedules the next days of posts by itself: one boy and one girl post a day, the
morning one between 8 and 10 AM and the afternoon one between 1 and 2 PM (random minutes), following your name flow
(A to Z, then your name themes, then A again). Claude Opus checks every name like a parent would and every card photo
(hands, feet, faces, too much skin, split frames, look-alikes); bad cards are remade. Nothing is scheduled unchecked.
Each post checks at most 60 saved names at a time (a random pick when there are more). A name Autopilot skipped shows
why on the Names page (Skip); if you bring it back, Autopilot never skips it again.
Posts are mostly two-word names (like "Sage Lily"); about 1 post in 4 uses single names, picked by the day and slot
(the Autopilot page shows "Two-word" or "Single" for each post). When there are too few two-word names, Autopilot
tries single names for that post before holding it.
Spec: `docs/superpowers/specs/2026-11-20-autopilot-design.md`.

1. Facebook posting must already work (the section above).
2. Supabase **SQL Editor**: run `supabase/migrations/022_autopilot.sql` (safe to run again, but not after 025, see Reels removed).
3. Make a secret: in PowerShell,
   `$b = New-Object byte[] 36; [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($b); [Convert]::ToBase64String($b)`.
   Copy it.
4. **Vercel** > Settings > Environment Variables (tick **Sensitive**, Production): `AUTOPILOT_SECRET` (the secret),
   `SUPABASE_SERVICE_ROLE_KEY` (Supabase > Project Settings > API keys > service_role / secret key), and
   `ANTHROPIC_API_KEY` if it is not there yet. Redeploy.
5. **Your PC**: in `worker/worker.env` add `AUTOPILOT_URL=https://<your site>.vercel.app` and
   `AUTOPILOT_SECRET=<the same secret>`. Restart the worker (Task Scheduler: end and run "Unique Names card worker").
   `worker/worker.log` says "worker 2.9.0".
6. Open **Autopilot** (sidebar; on a phone: More > Autopilot), pick **1 day** for the first try, press **Start**, and
   watch it: names, cards, checks, then both posts scheduled. Open each post and look at it before trusting 7 days.

Cost: the checks use Claude Opus 5.5, about $5 for a 7-day run (the page shows the real cost after each run).
If a run pauses (Claude credits, a key), fix it and press **Resume**. **Stop** ends a run at once; scheduled posts stay.
Stop and Resume say so when nothing changed. Posts that need you stay listed under "Needs you" after a run ends.

## Front card and the 3 best names first (existing install)
On a phone Facebook shows only the first 4 pictures of an album. Every new post now opens with a **front card**: a
picture from the same photoshoot with the post's title stamped big ("'S' Names" / for baby boy, "Biblical Names",
"A & R Names", "Baby Girl Names"). Its pose (10 poses, each made for the child's age) and the title's place (top or
bottom) change from post to post. The next 3 cards are the post's best names: on Today the app's AI picks them while it
writes the caption (at most about 8 s, and if it fails the post is made in the usual order); on Autopilot, Claude's name
check scores every name. Autopilot posts now get 8 to 14 names (10 to 16 cards with the front and closing cards) and go
out with 7 or more passed name cards. A front card that still fails its check after 2 remakes is left out (the
Autopilot activity says "Front card left out"); it never holds a post.
Spec: `docs/superpowers/specs/2026-11-21-front-card-design.md`.
Do these in this order:
1. Update: merge and push to GitHub so Vercel redeploys the website.
2. Restart the worker once its queue is empty (the PC has no card in line; Task Scheduler: **End** then **Run** "Unique
   Names card worker"). Check `worker/worker.log` says "worker 2.10.0". An older worker would stamp the title like a
   name. If a front card was made before the restart, press **Re-stamp** on that post.
3. Run migration 023 in Supabase: **SQL Editor**, paste and run `supabase/migrations/023_front_card.sql` (safe to run
   again). Until it runs, posts are made exactly as before: no front card and the names in their usual order.
4. **Settings > Front card**: on by default; switch it off to stop adding it to new posts. Posts already made or
   scheduled do not change.
5. On a post the front card has a **Front card** badge and always stays first (the closing card stays last) when you
   drag cards; Download and Facebook use the same order. New picture, Retry and Re-stamp work on it like on any card;
   its title comes from the post, so it has no name to edit or swap. On the PC it is saved as `00-front.jpg`.
6. Check one Today post and one Autopilot day on a phone: the first 4 pictures should be the front card and the 3 best
   names.

## US names (2026-11-24)
No new keys. Names now aim at the US, Canada, the UK and Australia (common and modern names: the US top 2,000 including the top 100, 5,000 for letters with few
names). AI suggestions and Autopilot use only those names. Two-word names: both words must be on the US list (the top 100 is fine).
1. Run `supabase/migrations/024_us_names_shop.sql` in the Supabase SQL Editor after this update (safe to run twice).
   It keeps the skipped names in the shop count. Until then the shop count is just lower.
2. Open the Names page and press **Check names against the US list** once. Autopilot keeps using library names until
   you do.
3. It says how many available and pending names are not US names and how many skipped "Not a US name" names pass now
   ("N names aren't US names. M skipped names can come back. (K checked) Apply?"). Pending names are checked too.
   Press **Apply** to skip the first and bring back the second, or **Cancel** to change nothing.
4. Skipped names show "Not a US name" on the Skip filter. Press Use again to bring one back; it is not skipped again.
   Skipped names stay in the names PDF and the shop count: they only stop being used in posts.
5. Names you add yourself (Add name, Paste many) are never checked. Used names and posts already made are not touched.
6. Autopilot skips letters that are short of US names (girls' Q, U and X today) and goes on to the next letter or theme.
7. Bulk undo, if ever needed: in the Supabase SQL Editor run
   `update names set status = 'available' where status = 'skip' and autopilot_note = 'Not a US name';`
8. Refresh the list once a year: run `npx tsx scripts/import-us-names.ts`, then commit `packs/unique-names/us-names.json`.

## Reels removed (2026-12-06)
Reels are gone from the website and the worker. The worker is now 2.11.0 and makes cards only.
Migration `025_remove_reels.sql` deletes the reel tables, the 8 reel settings, the reel job functions and the reel access rules for good. It cannot be undone. `claim_next_job` now hands out cards (and the Autopilot flag) only.
Do these in order:
1. Push to GitHub so Vercel redeploys the website.
2. Optional: if you want a copy of the reel tables, export them first. After step 4 they are gone.
3. **Stop** the worker first: Task Scheduler, **End** "Unique Names card worker". This keeps the old worker's reel queries from clashing with 025.
4. Supabase **SQL Editor**: paste and run `supabase/migrations/025_remove_reels.sql`. Run `022` first if you have not (it is needed before 025).
5. Start the worker again: Task Scheduler, **Run** "Unique Names card worker". `worker/worker.log` must say 2.11.0.
6. Supabase **Storage**: empty the `reels` bucket, then delete it. SQL cannot delete stored files, so this step is by hand.

Cautions:
- Never run `020` or `022` again after 025. If you run `022` by mistake, run `025` again and it repairs it. Do not re-run `005` to `014` either (some would quietly bring back reel tables or columns, and `009` fails).
- If the SQL Editor says "must be owner" when 025 drops the reel storage policies, 025 still finishes with a notice. The 3 leftover policies do nothing. You can delete them under Storage > Policies.
- `AI_SCRIPT_MODEL` and `AI_SCRIPT_EFFORT` are not used any more (they were for reel scripts). You can delete them. Keep `GEMINI_API_KEY`, `ANTHROPIC_API_KEY` and `AI_PROVIDER` (captions, names and Autopilot).
- In a worker pages file (`worker/pages/*.env`), the `REELS_OUTPUT` and `PREVIEW_*` keys are not used any more. An old file that still has them loads fine.

## Name Reels (2026-12-06)
Name Reels are 9:16 slideshow reels of baby names. Your PC makes them: ElevenLabs reads the names, ComfyUI makes the photos and the music (ACE-Step), and the worker joins it all into one video. You post or schedule them from the **Reels** page. Needs migration `026_name_reels.sql`, worker 2.12.0 and an ElevenLabs paid plan.
A reel never changes a name's status, so posts ignore reels. Reels only take the PC when no card is waiting, so posts are never delayed.
Do these in order:
1. Push to GitHub so Vercel redeploys the website.
2. ElevenLabs: get a paid plan (Starter or above). Make an API key (Developers > API Keys). Its permissions: **Text to Speech: Access** (needed); **Voices: Read**, **Models: Read** and **User: Read** are optional, for checks; everything else **No Access**. In `worker/worker.env` add the line `ELEVENLABS_API_KEY=` and paste your key after it. The key lives only on your PC, never in the website.
3. **Stop** the worker: Task Scheduler, **End** "Unique Names card worker".
4. Supabase **SQL Editor**: paste and run `supabase/migrations/026_name_reels.sql`. It needs `025` first and says so if you skipped it.
5. Start the worker again: Task Scheduler, **Run** "Unique Names card worker". `worker/worker.log` must say 2.12.2 (2.12.1: Eleven v4 voice; 2.12.2: 15 to 30 names per reel).
6. ComfyUI: these four ACE-Step 1.5 files must be in its models folder (the music step names the missing one): `acestep_v1.5_turbo.safetensors`, `qwen_0.6b_ace15.safetensors`, `qwen_1.7b_ace15.safetensors` and `ace_1.5_vae.safetensors`.
7. **Settings** > **Reels**: paste your ElevenLabs voice ID, press **Save**, then **Play sample**. If it says your PC couldn't make a sample, fix what it says, then press **Try again** there.
8. Supabase **SQL Editor**: paste and run `supabase/migrations/027_reel_name_count.sql` (names per reel; needs `026` first; no worker restart needed for it).
9. **Settings** > **Reels** > **Names per reel**: 15 to 30, or **Random** (each reel picks 15 to 30). Press **Save**.
10. **Reels** > **New reel**.

Optional first check (a sample reel): with the key added and ComfyUI open, open a terminal in the `worker` folder and run `python reel_look_test.py --env worker.env --voice <your voice ID>`. The MP4 lands in `OneDrive\Pictures\Unique Names\Reels`. Nothing is posted and the database is only read.

Posting a reel:
- Open the reel and use **Post now**, or **Schedule** and pick a date and time (the same window as posts). A scheduled reel stays on Facebook, so the PC and the app can be off.
- Scheduling reels has not been tried on your Page yet. Your first **Schedule** is the live check. If Facebook refuses it, the panel shows Facebook's message, and **Post now** still works.
- If a reel stops with a plain message (for example "out of credits" or "no voice"), fix it, then press **Try again**. After you change `worker/worker.env`, restart the worker first (Task Scheduler: **End**, then **Run**): it reads the key only when it starts.

Cautions:
- Each name slide says just the name (its meaning shows on screen), so a reel stays under Facebook's 90 seconds: 15 names make about 55 seconds, 30 names about 80.
- PC time: about 1.5 minutes per photo, so a 30-name reel (32 photos) takes about 45 minutes. Posts still go first.
- Costs: about 300 to 600 ElevenLabs credits per reel. The Claude name check costs a few cents.
- Facebook allows 30 reels a day.
- The reel's files in the `name-reels` storage bucket (video, music, voice, photos except the hook photo) are removed 2 days after the reel is posted. A scheduled reel keeps them until 2 days after its scheduled time. The copy on your PC stays in `OneDrive\Pictures\Unique Names\Reels`.
- Running `025` again after `026` turns reels off until you run `026` again.
- Never run `020` or `022` again.

## When something is wrong
- Header dot red, "PC offline": turn on the PC. The worker starts at login. **Generate** is disabled (the button says why) until the PC is back. "PC offline" shows 3 minutes after the PC stopped.
- Amber dot, "ComfyUI closed": open ComfyUI Desktop. **Generate** stays disabled until then; text edits and Re-stamp still work.
- A card failed: open it and press Retry. The reason is shown on the card.
- Worker log: `worker/worker.log` (it starts fresh each time the worker starts).
