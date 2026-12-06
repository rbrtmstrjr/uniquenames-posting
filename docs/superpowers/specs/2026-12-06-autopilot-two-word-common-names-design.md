# Autopilot two-word posts, and common modern names (2026-12-06)

## Goal
1. Autopilot only makes single-name posts. The owner posts mostly two-word names (first + middle, like "Ava Rose")
   and single names only sometimes.
2. The US-name rules are too strict. The AI can't find enough names, so posts get held. The owner wants **common,
   modern names**: not weird or made up, and not names mainly used in other countries such as India or Jamaica.

Owner decisions (2026-12-06):
- Two-word posts by default, single names sometimes: about 1 post in 4.
- Common and modern names: the US top 2,000, the top 100 included.
- Names skipped earlier as "Not a US name" come back if they pass the new rule.

## Part 1: common and modern names (Unique Names; Name Nest unchanged)

### The US range
- A single name passes when its best rank over the last 3 SSA years for that gender is **1 to 2,000**. The top
  100 is no longer excluded.
- Letters short of names still widen to 5,000, as today.
- The skip rule is unchanged: a letter is skipped when either gender has fewer than 16 names ranked 1 to 2,000.
  It now counts from rank 1.
- Two-word: both words in that gender's top 5,000. The first word may now be in the top 100.
- The AI's US choices list (`usCandidates`) starts at rank 1.

### AI instructions (`packs/unique-names/suggest.ts`)
- The "Uncommon but known: skip any name in the US top 100 ..." line becomes:
  `"Common and modern: names parents in the US, Canada, the UK and Australia love and give today; popular names are welcome. Never odd spellings of a common name (like Jaxxon or Xzavier), never made-up names.",`
- Drop "never in the US top 100 for that gender" from the audience lines.
- Drop the "Never use a name in the US top 100 ... for EITHER word" rule in the initials system. A classic every
  mom knows is fine now.
- In every origin wording ("Never names used mainly in South Asia, the Arab world, Iran or Turkey, East Asia or
  Africa"), add "or the Caribbean" after "Africa".

### Claude's names check (`lib/autopilot/judge-names.ts`)
- `"- it is made up, misspelled, or so rare that almost nobody has it"` becomes:
  `"- it is made up, looks weird, or is an odd spelling of a common name (like Jaxxon, Xzavier or Kaylee-Ann)"`.
  It no longer turns names down for being rare: every name comes from the US list.
- The origin line adds "or Caribbean (like Jamaican)" to its list of regions. Hebrew and Biblical, Greek, Latin,
  European, Celtic and Spanish or Latin American names stay fine.

### Names page
- **Check names against the US list** now also **brings back** names skipped earlier with the note "Not a US name"
  that pass the new rule. They become `available` again and the note is cleared.
- The preview says, for example, "12 names aren't US names. 230 skipped names can come back." Applying it does
  both.
- Names the owner skipped by hand, which have no note or a different note, are never touched.
- Updates are batched, 100 ids per request.
- The "US #5 · too common" label becomes just "US #5".

## Part 2: Autopilot makes two-word posts
- **Style per post.**
  - Two-word by default.
  - A post gets single names when `hash(day + slot) % 4 == 0`: about 1 in 4, fixed per planned post, the same on
    every tick and in the plan preview.
  - The function lives in `lib/autopilot/plan.ts`, which is pure and safe for the client.
  - `autopilot_items` gets no new column: the engine works the style out again from `day` and `slot`.
- **Names.**
  - The names step uses names of the post's style: the library's available two-word names, then AI suggestions
    for two-word names, then the US check (`keepUsNames`, two-word).
  - On a letter day the first word starts with the letter. On a theme day the judge checks the fit.
  - Two-word suggestions get no US choices list, since they are combinations. The two-word gate checks them.
  - New names are saved with the post's style.
- **Fallback.** If a two-word post can't reach 8 good names, the same item tries single names before it is held.
  The post is then made with single names.
- **The post** is created with its style. Front card, 3 best names first, card count (8–14 names), photo checks,
  captions, post times and the Q/U/X skip are unchanged.
- **The Autopilot page** shows "Two-word" or "Single" on each planned post in the preview and in the live list.

## Testing
- **US list:**
  - the 1–2,000 range (a top-100 name passes);
  - two-word with a top-100 first word passes;
  - the skip rule counts from rank 1 (Q, U and X still skipped with the real list);
  - `usCandidates` includes top-100 names.
- **Prompts:** no "top 100" exclusion; "Common and modern" present; "Caribbean" present.
- **Judge:** the new made-up/weird line; "Caribbean" in the origin line.
- **Cleanup:** restore of "Not a US name" names that pass; failing ones stay skipped; hand-skipped names untouched;
  both counts in the preview; the restore update clears the note; 100-id chunks.
- **Autopilot:**
  - the style function is deterministic and about 1 in 4 over many days;
  - the preview shows the style;
  - the names step uses two-word names for a two-word post and saves new names as two-word;
  - the fallback to single when two-word is short;
  - the engine creates the post with the right style.
- Name Nest unchanged.
