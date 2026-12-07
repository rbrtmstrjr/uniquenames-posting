# Makes ONE sample name reel so the owner can judge the look, the voice and the music before the feature is built on.
# It changes nothing in the database (it only reads: settings, a few available names, the newest card prompts).
#   python reel_look_test.py --voice <ELEVENLABS_VOICE_ID> [--gender girl] [--letter S] [--names 8] [--env <worker.env>]
# Needs worker.env: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, ELEVENLABS_API_KEY, COMFY_URL (keys are never printed).
# Output: <Pictures>\Unique Names\Reels\look-test <YYYY-MM-DD HHMM>.mp4
import argparse
import datetime
import os
import random
import sys
import time
import urllib.parse

import name_reels
import photo_look
import reel_mix
import reel_music
import reel_video
import reel_voice
from render import ComfyRenderer, JobError, default_output_root, fit_to_size, load_env, text_style
from supa import Supa

HERE = os.path.dirname(os.path.abspath(__file__))
PHOTO_W, PHOTO_H = 1088, 1920       # ComfyUI wants multiples of 16; fitted to 1080x1920 afterwards
MUSIC_TIMEOUT = 900


class Fail(Exception):
    """A plain-English reason to stop (printed, exit code 1)."""


def parse_args(argv=None):
    p = argparse.ArgumentParser(description="Make one sample name reel (reads the database, changes nothing).")
    p.add_argument("--voice", required=True, help="an ElevenLabs voice ID")
    p.add_argument("--gender", choices=("girl", "boy"), default="girl")
    p.add_argument("--letter", default="", help="only names that start with this letter")
    p.add_argument("--names", type=int, default=15, help="how many names (default 15; the app allows 15 to 30)")
    p.add_argument("--style", choices=("two-word", "single"), default="two-word", help="two-word names (default) or single names")
    p.add_argument("--env", default=os.path.join(HERE, "worker.env"), help="the worker.env to read (default: next to this script)")
    return p.parse_args(argv)


def hook_lines(gender, letter):
    """The hook's big line and small line, as the app makes them (packs/unique-names/reels.ts)."""
    if letter:
        return "'%s' Names" % letter.upper(), "for your baby %s" % gender
    return "Unique", "names for your baby %s" % gender


def pick_names(supa, gender, letter, count, style="two-word"):
    q = "select=name,meaning&status=eq.available&style=eq.%s&gender=eq.%s&meaning=not.is.null&limit=200" % (style, gender)
    if letter:
        q += "&name=ilike.%s" % urllib.parse.quote(letter[:1] + "*", safe="*")
    rows = [r for r in supa.select("names", q) if (r.get("meaning") or "").strip()]
    if not rows:
        raise Fail("No available %s names%s with a meaning were found." % (gender, " starting with " + letter.upper() if letter else ""))
    random.shuffle(rows)
    return rows[:count]


def newest_prompts(supa):
    """The prompts of the newest post's cards (kind post)."""
    newest = supa.select("cards", "kind=eq.post&select=post_id&order=created_at.desc&limit=1")
    if not newest or not newest[0].get("post_id"):
        raise Fail("There are no post cards yet to take picture prompts from.")
    rows = supa.select("cards", "kind=eq.post&post_id=eq.%s&select=prompt,position&order=position.asc&limit=10"
                       % urllib.parse.quote(str(newest[0]["post_id"]), safe=""))
    prompts = [r["prompt"] for r in rows if (r.get("prompt") or "").strip()]
    if not prompts:
        raise Fail("The newest post has no picture prompts.")
    return prompts


def main(argv=None):
    args = parse_args(argv)
    cfg = load_env(args.env)
    for key in ("SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY"):
        if not (cfg.get(key) or "").strip():
            raise Fail("%s is missing from %s." % (key, args.env))
    if not (cfg.get("ELEVENLABS_API_KEY") or "").strip():
        raise Fail("ELEVENLABS_API_KEY is missing from %s. Add the line ELEVENLABS_API_KEY=... and run this again." % args.env)
    comfy = (cfg.get("COMFY_URL") or "http://127.0.0.1:8188").strip()
    letter = args.letter.strip().upper()[:1]
    count = max(1, args.names)
    timings = []
    clock = [time.time()]

    def phase(name):
        now = time.time()
        timings.append((name, now - clock[0]))
        clock[0] = now

    renderer = ComfyRenderer(comfy, int(cfg.get("GENERATE_TIMEOUT_SECONDS", "300")), log=print)
    if not renderer.health()["ok"]:
        raise Fail("ComfyUI is not open at %s. Open ComfyUI Desktop on this PC, then run this again." % comfy)

    supa = Supa(cfg["SUPABASE_URL"].strip(), cfg["SUPABASE_SERVICE_ROLE_KEY"].strip())
    rows = supa.select("settings", "id=eq.1&select=*")
    if not rows:
        raise Fail("The settings row is missing in the database.")
    settings = rows[0]
    style = text_style(settings)
    handle = name_reels.page_handle(settings)
    names = pick_names(supa, args.gender, letter, count, args.style)
    prompts = newest_prompts(supa)
    print("names: %s" % ", ".join(n["name"] for n in names))
    phase("read the database")

    missing = reel_music.missing_models(comfy)
    if missing:
        print("The music models are missing, so this reel has NO music. Missing: %s" % ", ".join(missing))

    # pictures: hook + names + closing
    look = photo_look.settings(cfg, log=print)
    photos = []
    for i in range(len(names) + 2):
        prompt = reel_video.tall_prompt(prompts[i % len(prompts)])
        print("picture %d of %d" % (i + 1, len(names) + 2))
        img = fit_to_size(renderer.generate_photo(prompt, random.randrange(2 ** 32), PHOTO_W, PHOTO_H), reel_video.W, reel_video.H)
        if look and any(look):
            img = photo_look.apply_look(img, vibrance=look[0], texture=look[1])
        photos.append(img)
    phase("pictures")

    # voice
    eleven = reel_voice.ElevenLabs(cfg["ELEVENLABS_API_KEY"].strip())
    lines = [("hook",) + hook_lines(args.gender, letter)]
    lines += [("name", n["name"].strip(), n["meaning"].strip()) for n in names]
    lines += [("closing", "Want more baby names?", "Please follow us.")]
    slides, wavs = [], []
    for (kind, title, meaning), photo in zip(lines, photos):
        # a name slide says just the name (the meaning is on screen); the hook and the closing slide say both lines
        spoken = "%s." % title if kind == "name" else ("%s %s" % (title, meaning)).replace("'", "")
        wav = reel_voice.mp3_to_wav48(eleven.speak(args.voice, spoken))
        wavs.append(wav)
        slides.append(reel_video.SlideMedia(kind, photo, title, meaning, reel_voice.wav_seconds(wav)))
    phase("voice")

    segs, total = reel_video.timeline(slides)
    music = None
    if not missing:
        music = reel_music.make_bed(comfy, total + name_reels.MUSIC_SPARE, random.randrange(2 ** 32), MUSIC_TIMEOUT)
    phase("music")

    out_dir = os.path.join(default_output_root(), "Reels")
    os.makedirs(out_dir, exist_ok=True)
    out = os.path.join(out_dir, "look-test %s.mp4" % datetime.datetime.now().strftime("%Y-%m-%d %H%M"))
    seconds = reel_video.make_reel(slides, wavs, music, style, handle, out)
    phase("mix and video")

    for name, secs in timings:
        print("%-18s %6.1f s" % (name, secs))
    print("Reel length: %.1f s" % seconds)
    print("Saved: %s" % out)
    return 0


def run(argv=None):
    try:
        return main(argv)
    except (Fail, JobError) as e:
        print(str(e))
    except Exception as e:  # a database or network problem: say it plainly, never print keys
        print("Something went wrong: %s: %s" % (type(e).__name__, str(e)[:200]))
    return 1


if __name__ == "__main__":
    sys.exit(run())
