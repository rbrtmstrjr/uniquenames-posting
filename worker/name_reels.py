# Name Reels (2.12.0): the PC makes a 9:16 slideshow reel of baby names one step at a time. The database hands out ONE
# step per claim (supabase/migrations/026_name_reels.sql: claim_next_name_reel_step), and jobs.Runner passes it to
# ReelSteps.run: sample (the owner's voice sample), voice (one ElevenLabs line per slide), photo (one picture),
# music (one ACE-Step bed, MUSIC_SPARE s longer than the reel), render (mix + video; a bed that ends before the reel, after
# an edit made the lines longer, is dropped first so the next claim makes new music). Every save is version-guarded: a slide is written with
# id=eq.X&version=eq.V and a reel with id=eq.X&version=eq.V, so a result the owner edited past is dropped (its uploads are
# removed and the claim is cleared, so the edited reel carries on at once instead of waiting for the 10-minute requeue).
# Files live in the 'name-reels' bucket; the finished MP4 also stays on this PC in <output root>\Reels.
import datetime
import io
import os
import re
import time
import traceback
import urllib.parse

from PIL import Image

import photo_look
import reel_mix
import reel_music
import reel_video
import reel_voice
from render import JobError, fit_to_size, text_style
from supa import SupaError

REEL_BUCKET = "name-reels"
SAMPLE_TEXT = "Hi mama! Here are some beautiful baby names you'll love."
PHOTO_W, PHOTO_H = 1088, 1920       # ComfyUI wants multiples of 16; fitted to 1080x1920 afterwards
MUSIC_TIMEOUT = 900
MUSIC_SPARE = 6.0                   # the bed is made this much longer than the reel, so a slightly longer line still fits
MAX_TRIES = 3                       # the claim counts every try: the 3rd failure needs the owner
CLEANUP_EVERY = 3600.0              # the storage cleanup looks at most once an hour
CLEANUP_AFTER_DAYS = 2

NO_KEY = ("ElevenLabs key missing: add ELEVENLABS_API_KEY to worker.env, then restart the worker (Task Scheduler: End, "
          "then Run) and press Try again.")
NO_VOICE = "Pick a voice in Settings > Reels, then press Try again."
NO_NET_SAVE = "Couldn't reach the internet to save this reel. Press Try again."
NO_NET_LOAD = "Couldn't reach the internet to load a file for this reel. Press Try again."
STALE = "stale reel result dropped (the reel changed while it was being made)"
DEFAULT_HANDLE = "@unique_names"    # the settings column's default (render.validate_card falls back to it too)


def now_iso():
    return datetime.datetime.now(datetime.timezone.utc).isoformat()


def _is_http_4xx(e):
    return re.search(r"HTTP 4\d\d", str(e)) is not None


def _safe_filename(text):
    s = re.sub(r'[<>:"/\\|?*\x00-\x1f]+', " ", str(text))
    s = re.sub(r"\s+", " ", s).strip(" .")
    return s[:80] or "reel"


def page_handle(settings):
    """The page's @handle exactly as its cards stamp it: the handle of the page's own settings row (each page is its own
    project, so Name Nest gets its own); a row without one gets the column's default, like the cards."""
    return str(settings.get("handle") or DEFAULT_HANDLE)


def _seconds(value):
    try:
        return round(float(value), 2)
    except (TypeError, ValueError):
        raise JobError("A reel line has no voice length yet. Press Try again.")


def _total(slides):
    """The reel's length in seconds from its slides' voice lengths (kind + voice_seconds, in order)."""
    return reel_video.timeline([reel_video.SlideMedia(s["kind"], None, "", "", _seconds(s.get("voice_seconds")))
                                for s in slides])[1]


class ReelSteps:
    def __init__(self, supa, renderer, eleven, output_root, cache_dir, log=print, beat=None, look=None):
        self.supa = supa
        self.renderer = renderer
        self.eleven = eleven             # reel_voice.ElevenLabs, or None when there is no ELEVENLABS_API_KEY
        self.output_root = output_root
        self.cache_dir = cache_dir
        self.log = log
        self.beat = beat                 # called now and then during the long music wait (keeps the heartbeat honest)
        self.look = look                 # (vibrance, texture) for new photos, like the cards; None / 0,0 = off
        self.next_cleanup = 0.0

    # ------------------------------------------------------------ one step
    def run(self, job):
        """Run the claimed step. True if a step ran (a failed one counts: it was claimed and answered)."""
        step = job.get("step")
        reel = job.get("reel") or {}
        self.log("name reel: %s step%s" % (step, " (%s)" % reel["id"] if reel.get("id") else ""))
        try:
            if step == "sample":
                self._sample(job)
            elif step == "voice":
                self._voice(reel, job.get("slides") or [])
            elif step == "photo":
                self._photo(reel, (job.get("slides") or [None])[0])
            elif step == "music":
                self._music(reel)
            elif step == "render":
                self._render(reel, job.get("slides") or [])
            else:
                self.log("unknown name reel step: %r (skipped; update the worker)" % (step,))
                return False
        except Exception as e:
            if not isinstance(e, JobError):
                self.log(traceback.format_exc())
            msg = str(e) if isinstance(e, JobError) else "Something went wrong on your PC: %s" % (str(e) or type(e).__name__)
            if step == "sample":
                self._sample_failed(job, msg)
            elif reel.get("id"):
                self._fail(reel, msg)
        return True

    # ------------------------------------------------------------ the steps
    def _sample(self, job):
        voice_id = job.get("voice_id")
        if not voice_id:
            raise JobError(NO_VOICE)
        mp3 = self._speaker().speak(voice_id, SAMPLE_TEXT)
        path = "samples/%s.mp3" % voice_id
        self._upload(path, mp3, "audio/mpeg")
        self._net(lambda: self.supa.update("settings", "id=eq.1", {
            "voice_sample_path": path, "voice_sample_voice_id": voice_id, "voice_sample_error": None,
            "voice_sample_claimed_at": None}), NO_NET_SAVE)

    def _sample_failed(self, job, msg):
        """The sample could not be made: Settings > Reels shows why, with Try again. It is marked as tried for this voice
        (no sample, the error), so it is not asked for again every 5 minutes; Try again or a new voice asks again."""
        self.log("voice sample failed: %s" % msg[:300])
        voice_id = job.get("voice_id")
        if not voice_id:
            return
        try:
            self._net(lambda: self.supa.update("settings", "id=eq.1", {
                "voice_sample_path": None, "voice_sample_voice_id": voice_id, "voice_sample_error": msg[:300],
                "voice_sample_claimed_at": None}), NO_NET_SAVE)
        except Exception as e:
            self.log("could not save why the voice sample failed (asked again in a few minutes): %s" % e)

    def _voice(self, reel, slides):
        eleven = self._speaker()
        voice_id = reel.get("voice_id")
        if not voice_id:
            raise JobError(NO_VOICE)
        for slide in slides:
            spoken = slide["spoken"]
            key = reel_voice.voice_key(voice_id, spoken)
            mp3 = eleven.speak(voice_id, spoken)
            seconds = _seconds(reel_voice.wav_seconds(reel_voice.mp3_to_wav48(mp3)))
            path = "voice/%s/%s-%s.mp3" % (reel["id"], slide["id"], key)
            self._upload(path, mp3, "audio/mpeg")
            if not self._save_slide(slide, {"voice_path": path, "voice_seconds": seconds, "voice_key": key}):
                self._stale(reel, [path])
                return
            self._cache_put(path, mp3)
        self._release(reel, {})

    def _photo(self, reel, slide):
        if not slide:
            raise JobError("This reel has no picture to make. Press Try again.")
        photo = self.renderer.generate_photo(reel_video.tall_prompt(slide["prompt"]), int(slide["seed"]), PHOTO_W, PHOTO_H)
        photo = fit_to_size(photo, reel_video.W, reel_video.H)
        if self.look and any(self.look):
            photo = photo_look.apply_look(photo, vibrance=self.look[0], texture=self.look[1])
        buf = io.BytesIO()
        photo.convert("RGB").save(buf, "JPEG", quality=92, optimize=True)
        data = buf.getvalue()
        path = "photos/%s/%s-v%d.jpg" % (reel["id"], slide["id"], int(slide["version"]))
        self._upload(path, data, "image/jpeg")
        if not self._save_slide(slide, {"photo_path": path}):
            self._stale(reel, [path])
            return
        self._cache_put(path, data)
        self._release(reel, {})

    def _music(self, reel):
        comfy = self.renderer.comfy
        missing = reel_music.missing_models(comfy)
        if missing:
            raise JobError("ComfyUI is missing the music model files: %s. Add them, then press Try again." % ", ".join(missing))
        rows = self._net(lambda: self.supa.select(
            "name_reel_slides", "reel_id=eq.%s&select=kind,position,voice_seconds&order=position.asc"
            % urllib.parse.quote(str(reel["id"]), safe="")), NO_NET_LOAD)
        if not rows:
            raise JobError("This reel has no slides. Press Try again.")
        total = _total(rows)
        bed = reel_music.make_bed(comfy, total + MUSIC_SPARE, int(reel.get("music_seed") or 0), MUSIC_TIMEOUT, self.beat,
                                  ns=getattr(self.renderer, "namespace", None))
        path = self._music_path(reel)
        self._upload(path, bed, "audio/flac")
        if not self._release(reel, {"music_path": path}):
            self._remove([path])
            return
        self._cache_put(path, bed)

    def _render(self, reel, slides):
        if not slides:
            raise JobError("This reel has no slides. Press Try again.")
        for s in slides:
            if not s.get("photo_path") or not s.get("voice_path"):
                raise JobError("A picture or voice line is missing from this reel. Press Try again.")
        music = self._load(reel["music_path"]) if reel.get("music_path") else None
        if music is not None and self._music_too_short(reel, music, _total(slides)):
            return
        settings = self._settings()
        style, handle = text_style(settings), page_handle(settings)
        media, wavs = [], []
        for s in slides:
            photo = Image.open(io.BytesIO(self._load(s["photo_path"]))).convert("RGB")
            wav = reel_voice.mp3_to_wav48(self._load(s["voice_path"]))
            if s["kind"] == "name":  # the name and its meaning as written on screen, never say_as (that is only for the voice)
                title, meaning = s.get("name") or "", s.get("meaning") or ""
            elif s.get("name"):  # the hook's / closing slide's big line and small line (reels made since 2026-12-07)
                title, meaning = s["name"], s.get("meaning") or ""
            else:  # an older reel: the reel title / the follow line, one block
                title, meaning = reel["title"] if s["kind"] == "hook" else reel["follow_line"], ""
            media.append(reel_video.SlideMedia(s["kind"], photo, title, meaning, _seconds(s.get("voice_seconds"))))
            wavs.append(wav)
        out_dir = os.path.join(self.output_root, "Reels")
        os.makedirs(out_dir, exist_ok=True)
        # the reel's id in the name: two reels with the same title on the same day never overwrite each other
        out = os.path.join(out_dir, "%s %s %s.mp4" % (datetime.date.today().isoformat(), _safe_filename(reel["title"]),
                                                      str(reel["id"])[:8]))
        seconds = reel_video.make_reel(media, wavs, music, style, handle, out, self.log)
        with open(out, "rb") as f:
            data = f.read()
        path = "video/%s/v%d.mp4" % (reel["id"], int(reel["version"]))
        self._upload(path, data, "video/mp4", timeout=300)
        values = {"video_path": path, "video_seconds": round(seconds, 2), "pc_path": out, "status": "ready", "error": None}
        if not self._release(reel, values):
            self._remove([path])

    def _music_path(self, reel):
        return "music/%s/v%d.flac" % (reel["id"], int(reel["version"]))

    def _music_too_short(self, reel, music, total):
        """True when the music bed ends before the reel does (the lines got longer after it was made, e.g. a swapped
        name or a new say-as): the bed is dropped with a version-guarded save (its file removed after the save), so the
        next claim makes new music and then renders. A bed made for this very version is used as it is (padded with
        silence): asking again would make the same short bed forever."""
        seconds = reel_mix.audio_seconds(music)
        if seconds is None or seconds >= total - 0.01:
            return False
        if reel["music_path"] == self._music_path(reel):
            self.log("name reel: the new music is %.1f s, shorter than the reel (%.1f s); its end is silent" % (seconds, total))
            return False
        self.log("name reel: the music (%.1f s) is shorter than the reel now (%.1f s); new music first" % (seconds, total))
        if self._release(reel, {"music_path": None}):
            self._remove([reel["music_path"]])
        return True

    # ------------------------------------------------------------ saving
    def _save_slide(self, slide, values):
        """True if the slide row took it, False if it moved on (0 rows matched)."""
        match = "id=eq.%s&version=eq.%d" % (slide["id"], int(slide["version"]))
        return bool(self._net(lambda: self.supa.update("name_reel_slides", match, values, returning=True), NO_NET_SAVE))

    def _reel_match(self, reel):
        return "id=eq.%s&version=eq.%d" % (reel["id"], int(reel["version"]))

    def _release(self, reel, values):
        """A step succeeded: the reel's own columns plus attempts = 0 and no claim. False if the reel moved on (the claim
        is cleared anyway so the edited reel continues at once)."""
        body = dict(values, attempts=0, claimed_at=None)
        if self._net(lambda: self.supa.update("name_reels", self._reel_match(reel), body, returning=True), NO_NET_SAVE):
            return True
        self.log(STALE)
        self._clear_claim(reel)
        return False

    def _clear_claim(self, reel):
        try:
            self._net(lambda: self.supa.update("name_reels", "id=eq.%s" % reel["id"], {"claimed_at": None}), NO_NET_SAVE)
        except Exception as e:
            self.log("could not clear the reel's claim: %s" % e)

    def _stale(self, reel, paths):
        self.log(STALE)
        self._remove(paths)
        self._clear_claim(reel)

    def _fail(self, reel, msg):
        """The step failed: write the plain message. Tries 1 and 2 keep the reel 'making' (the next poll tries again);
        the 3rd needs the owner. A stale match still clears the claim."""
        body = {"error": msg[:300], "claimed_at": None}
        if int(reel.get("attempts") or 0) >= MAX_TRIES:
            body["status"] = "attention"
        try:
            if not self._net(lambda: self.supa.update("name_reels", self._reel_match(reel), body, returning=True), NO_NET_SAVE):
                self._clear_claim(reel)
        except Exception as e:
            self.log("could not mark the reel failed: %s" % e)

    # ------------------------------------------------------------ helpers
    def _speaker(self):
        if self.eleven is None:
            raise JobError(NO_KEY)
        return self.eleven

    def _settings(self):
        rows = self._net(lambda: self.supa.select("settings", "id=eq.1&select=*"), NO_NET_LOAD)
        if not rows:
            raise JobError("The settings row is missing. Run supabase/schema.sql again.")
        return dict(rows[0])

    def _upload(self, path, data, content_type, timeout=None):
        if timeout:
            self._net(lambda: self.supa.upload(REEL_BUCKET, path, data, content_type, timeout=timeout), NO_NET_SAVE)
        else:
            self._net(lambda: self.supa.upload(REEL_BUCKET, path, data, content_type), NO_NET_SAVE)

    def _remove(self, paths):
        paths = [p for p in paths if p]
        if not paths:
            return
        try:
            self.supa.remove(REEL_BUCKET, paths)
        except Exception as e:
            self.log("could not remove reel files: %s" % e)
        for p in paths:
            try:
                os.remove(self._cache_file(p))
            except OSError:
                pass

    def _net(self, fn, reason):
        """Retry through network blips; if it still fails, raise a plain-language JobError."""
        try:
            return self._retry(fn)
        except SupaError as e:
            if _is_http_4xx(e):
                raise JobError("Supabase refused this request: %s" % str(e)[:200])
            raise JobError(reason)

    def _retry(self, fn, tries=4):
        delay = 1.0
        for i in range(tries):
            try:
                return fn()
            except SupaError as e:
                if i == tries - 1 or _is_http_4xx(e):
                    raise
                time.sleep(delay)
                delay = min(delay * 2, 15)

    def _cache_file(self, path):
        return os.path.join(self.cache_dir, path.replace("/", "_"))

    def _cache_put(self, path, data):
        try:
            os.makedirs(self.cache_dir, exist_ok=True)
            with open(self._cache_file(path), "wb") as f:
                f.write(data)
        except OSError as e:
            self.log("cache write failed: %s" % e)

    def _load(self, path):
        f = self._cache_file(path)
        if os.path.exists(f):
            with open(f, "rb") as fh:
                return fh.read()
        try:
            data = self._retry(lambda: self.supa.download(REEL_BUCKET, path))
        except SupaError as e:
            if _is_http_4xx(e):
                raise JobError("A file of this reel is missing from storage (%s). Press Try again." % path)
            raise JobError(NO_NET_LOAD)
        self._cache_put(path, data)
        return data

    # ------------------------------------------------------------ cleanup
    def cleanup_due(self, now=None):
        """Storage cleanup, at most once an hour: reels that went live more than 2 days ago (published: when it was posted; scheduled: when it goes live) lose their video, music,
        voice lines and every photo except the hook's (the PC copy of the video stays). Returns how many reels it cleaned."""
        clock = time.time()
        if clock < self.next_cleanup:
            return 0
        self.next_cleanup = clock + CLEANUP_EVERY
        now = now or datetime.datetime.now(datetime.timezone.utc)
        cutoff = (now - datetime.timedelta(days=CLEANUP_AFTER_DAYS)).isoformat()
        rows = self.supa.select(
            "name_reels", "video_path=not.is.null&files_removed_at=is.null"
            "&or=(and(fb_state.eq.published,fb_attempt_at.lt.%(c)s),and(fb_state.eq.scheduled,fb_scheduled_for.lt.%(c)s))"
            "&select=id,video_path,music_path,name_reel_slides(kind,photo_path,voice_path)&limit=20"
            % {"c": urllib.parse.quote(cutoff, safe="")})
        done = 0
        for r in rows or []:
            paths = [r.get("video_path"), r.get("music_path")]
            for s in r.get("name_reel_slides") or []:
                paths.append(s.get("voice_path"))
                if s.get("kind") != "hook":
                    paths.append(s.get("photo_path"))
            try:
                paths = [p for p in paths if p]
                if paths:
                    self.supa.remove(REEL_BUCKET, paths)
                self.supa.update("name_reels", "id=eq.%s" % r["id"],
                                 {"video_path": None, "music_path": None, "files_removed_at": now.isoformat()})
            except Exception as e:
                self.log("could not clean up reel %s (tried again in an hour): %s" % (r.get("id"), str(e)[:160]))
                continue
            for p in paths:
                try:
                    os.remove(self._cache_file(p))
                except OSError:
                    pass
            done += 1
        if done:
            self.log("name reels: removed the storage files of %d posted reel(s)" % done)
        return done
