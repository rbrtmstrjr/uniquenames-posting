# The Name Reels steps (2.12.0) against an in-memory Supabase, a fake renderer, a fake ElevenLabs and fake music/video.
# No network, no ComfyUI, no ffmpeg.
import datetime
import io
import os
import shutil
import tempfile
import unittest
import wave
from unittest import mock

from PIL import Image

import jobs
import name_reels
from name_reels import NO_KEY, REEL_BUCKET, SAMPLE_TEXT, ReelSteps
from render import JobError
from supa import SupaError


def wav(seconds=1.0):
    buf = io.BytesIO()
    with wave.open(buf, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(48000)
        w.writeframes(b"\x00\x00" * int(48000 * seconds))
    return buf.getvalue()


class FakeSupa:
    def __init__(self):
        self.updates, self.uploads, self.removed, self.selects = [], {}, [], []
        self.zero = set()          # tables whose version-guarded updates match 0 rows (the owner edited meanwhile)
        self.fail_all_updates = False
        self.rows = {}             # table -> rows a select answers
        self.upload_args = []

    def select(self, table, query):
        self.selects.append((table, query))
        return self.rows.get(table, [])

    def update(self, table, match, values, returning=False):
        if self.fail_all_updates:
            raise SupaError("PATCH x -> HTTP 400 nope")
        self.updates.append((table, match, values))
        if returning:
            return [] if (table in self.zero and "version=eq." in match) else [{"id": "x"}]

    def upload(self, bucket, path, data, content_type="image/jpeg", timeout=None):
        self.upload_args.append((bucket, path, content_type))
        self.uploads[path] = data

    def download(self, bucket, path):
        if path not in self.uploads:
            raise SupaError("GET x -> HTTP 404 not found")
        return self.uploads[path]

    def remove(self, bucket, paths):
        assert bucket == REEL_BUCKET
        self.removed.extend(paths)


class FakeRenderer:
    comfy = "http://comfy"
    namespace = "unique-names"

    def __init__(self):
        self.asked = []

    def generate_photo(self, prompt, seed, width, height):
        self.asked.append((prompt, seed, width, height))
        return Image.new("RGB", (width, height), (90, 60, 40))


class FakeEleven:
    def __init__(self):
        self.said = []

    def speak(self, voice_id, text):
        self.said.append((voice_id, text))
        return b"mp3:" + text.encode()


def reel(**over):
    r = {"id": "r1", "version": 3, "attempts": 1, "voice_id": "VOICE12345", "title": "Unique baby girl names",
         "follow_line": "Follow for more baby names.", "music_path": None, "music_seed": 11, "status": "making"}
    r.update(over)
    return r


def slide(i, kind="name", **over):
    # only a name slide has a name by default (an older reel's hook / closing slide has none)
    s = {"id": "s%d" % i, "version": 2, "position": i, "kind": kind, "name": "Arlo" if kind == "name" else None,
         "meaning": "peak" if kind == "name" else None,
         "say_as": "AR-lo", "spoken": "Arlo. It means peak.", "prompt": "a baby, Composition: square frame", "seed": 5,
         "photo_path": None, "voice_path": None, "voice_seconds": 1.5, "voice_key": None}
    s.update(over)
    return s


class Base(unittest.TestCase):
    def setUp(self):
        self.root = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, self.root, True)
        self.supa, self.r, self.eleven, self.logs = FakeSupa(), FakeRenderer(), FakeEleven(), []
        self.steps = ReelSteps(self.supa, self.r, self.eleven, os.path.join(self.root, "out"), os.path.join(self.root, "cache"),
                               log=self.logs.append)
        for target, value in (("name_reels.reel_voice.mp3_to_wav48", lambda mp3: wav(2.0)), ("name_reels.time.sleep", None)):
            p = mock.patch(target, value) if value else mock.patch(target)
            p.start()
            self.addCleanup(p.stop)

    def reel_updates(self):
        return [(m, v) for t, m, v in self.supa.updates if t == "name_reels"]


class SampleTest(Base):
    def test_sample_speaks_uploads_and_saves_on_settings(self):
        self.assertTrue(self.steps.run({"step": "sample", "voice_id": "VOICE12345"}))
        self.assertEqual(self.eleven.said, [("VOICE12345", SAMPLE_TEXT)])
        self.assertIn("samples/VOICE12345.mp3", self.supa.uploads)
        self.assertEqual(self.supa.upload_args[0][0], REEL_BUCKET)
        self.assertEqual(self.supa.updates, [("settings", "id=eq.1", {
            "voice_sample_path": "samples/VOICE12345.mp3", "voice_sample_voice_id": "VOICE12345", "voice_sample_error": None,
            "voice_sample_claimed_at": None})])

    def failed_sample(self, msg):
        return [("settings", "id=eq.1", {"voice_sample_path": None, "voice_sample_voice_id": "VOICE12345",
                                         "voice_sample_error": msg, "voice_sample_claimed_at": None})]

    def test_sample_without_a_key_says_why_on_settings(self):
        # marked as tried for this voice (so it is not asked again every 5 minutes) with the plain message to show
        self.steps.eleven = None
        self.assertTrue(self.steps.run({"step": "sample", "voice_id": "VOICE12345"}))
        self.assertEqual(self.supa.updates, self.failed_sample(NO_KEY))
        self.assertEqual(self.supa.uploads, {})
        self.assertTrue(any("ElevenLabs key missing" in m for m in self.logs))

    def test_an_elevenlabs_refusal_is_saved_cut_at_300(self):
        self.steps.eleven = mock.Mock()
        self.steps.eleven.speak.side_effect = JobError("ElevenLabs: voice not found. " + "x" * 400)
        self.steps.run({"step": "sample", "voice_id": "VOICE12345"})
        (_t, _m, values), = self.supa.updates
        self.assertEqual(len(values["voice_sample_error"]), 300)
        self.assertTrue(values["voice_sample_error"].startswith("ElevenLabs: voice not found."))
        self.assertIsNone(values["voice_sample_path"])

    def test_an_unexpected_sample_error_is_worded_plainly(self):
        self.steps.eleven = mock.Mock()
        self.steps.eleven.speak.side_effect = ValueError("bad thing")
        self.steps.run({"step": "sample", "voice_id": "VOICE12345"})
        self.assertEqual(self.supa.updates, self.failed_sample("Something went wrong on your PC: bad thing"))

    def test_a_failed_error_save_is_only_logged(self):
        self.steps.eleven = None
        self.supa.fail_all_updates = True
        self.assertTrue(self.steps.run({"step": "sample", "voice_id": "VOICE12345"}))
        self.assertTrue(any("could not save why the voice sample failed" in m for m in self.logs))


class VoiceTest(Base):
    def test_every_slide_is_voiced_and_saved_version_guarded(self):
        slides = [slide(0, "hook", spoken="Unique baby girl names"), slide(1), slide(2, "closing", spoken="Follow us")]
        self.steps.run({"step": "voice", "reel": reel(), "slides": slides})
        self.assertEqual([t for _v, t in self.eleven.said], [s["spoken"] for s in slides])
        slide_updates = [(m, v) for t, m, v in self.supa.updates if t == "name_reel_slides"]
        self.assertEqual([m for m, _v in slide_updates], ["id=eq.s%d&version=eq.2" % i for i in range(3)])
        v = slide_updates[1][1]
        self.assertEqual(v["voice_seconds"], 2.0)
        self.assertEqual(v["voice_path"], "voice/r1/s1-%s.mp3" % v["voice_key"])
        self.assertIn(v["voice_path"], self.supa.uploads)
        self.assertEqual(self.reel_updates(), [("id=eq.r1&version=eq.3", {"attempts": 0, "claimed_at": None})])

    def test_the_voice_is_made_from_spoken_not_the_name(self):
        self.steps.run({"step": "voice", "reel": reel(), "slides": [slide(1, spoken="Ar-lo. It means peak.")]})
        self.assertEqual(self.eleven.said[0][1], "Ar-lo. It means peak.")

    def test_a_stale_slide_removes_its_upload_and_clears_the_claim(self):
        self.supa.zero = {"name_reel_slides"}
        self.steps.run({"step": "voice", "reel": reel(), "slides": [slide(1), slide(2)]})
        self.assertEqual(len(self.eleven.said), 1)          # stopped at the first stale slide
        self.assertEqual(len(self.supa.removed), 1)
        self.assertEqual(self.reel_updates(), [("id=eq.r1", {"claimed_at": None})])

    def test_no_key_and_no_voice_messages(self):
        self.steps.eleven = None
        self.steps.run({"step": "voice", "reel": reel(attempts=1), "slides": [slide(1)]})
        self.assertEqual(self.reel_updates()[0][1]["error"],
                         "ElevenLabs key missing: add ELEVENLABS_API_KEY to worker.env, then restart the worker (Task Scheduler: "
                         "End, then Run) and press Try again.")
        self.steps.eleven = self.eleven
        self.steps.run({"step": "voice", "reel": reel(voice_id=None), "slides": [slide(1)]})
        self.assertEqual(self.reel_updates()[1][1]["error"], "Pick a voice in Settings > Reels, then press Try again.")


class PhotoTest(Base):
    def test_photo_is_made_fitted_uploaded_and_saved(self):
        self.steps.run({"step": "photo", "reel": reel(), "slides": [slide(1)]})
        self.assertEqual(self.r.asked[0][1:], (5, 1088, 1920))
        self.assertIn("Composition: tall vertical 9:16 frame", self.r.asked[0][0])
        path = "photos/r1/s1-v2.jpg"
        img = Image.open(io.BytesIO(self.supa.uploads[path]))
        self.assertEqual(img.size, (1080, 1920))
        self.assertEqual(self.supa.updates[0], ("name_reel_slides", "id=eq.s1&version=eq.2", {"photo_path": path}))
        self.assertEqual(self.reel_updates(), [("id=eq.r1&version=eq.3", {"attempts": 0, "claimed_at": None})])

    def test_a_saved_photo_removes_nothing(self):
        # (the website removes a replaced photo when the owner asks for a new one; the step only gets slides with none)
        self.steps.run({"step": "photo", "reel": reel(), "slides": [slide(1)]})
        self.assertEqual(self.supa.removed, [])

    def test_a_stale_photo_is_removed(self):
        self.supa.zero = {"name_reel_slides"}
        self.steps.run({"step": "photo", "reel": reel(), "slides": [slide(1)]})
        self.assertEqual(self.supa.removed, ["photos/r1/s1-v2.jpg"])
        self.assertEqual(self.reel_updates(), [("id=eq.r1", {"claimed_at": None})])


class MusicTest(Base):
    def run_music(self, **over):
        self.supa.rows["name_reel_slides"] = [{"kind": "hook", "position": 0, "voice_seconds": 2.0},
                                              {"kind": "name", "position": 1, "voice_seconds": 3.0},
                                              {"kind": "closing", "position": 2, "voice_seconds": 2.0}]
        with mock.patch("name_reels.reel_music.missing_models", return_value=over.get("missing", [])), \
                mock.patch("name_reels.reel_music.make_bed", return_value=b"flac") as bed:
            self.steps.run({"step": "music", "reel": reel(), "slides": []})
        return bed

    def test_music_is_the_estimated_total_plus_six(self):
        from reel_video import SlideMedia, timeline
        total = timeline([SlideMedia("hook", None, "", "", 2.0), SlideMedia("name", None, "", "", 3.0),
                          SlideMedia("closing", None, "", "", 2.0)])[1]
        bed = self.run_music()
        args = bed.call_args[0]
        self.assertEqual(args[0], "http://comfy")
        self.assertAlmostEqual(args[1], total + 6)
        self.assertEqual(args[2], 11)
        self.assertIn("music/r1/v3.flac", self.supa.uploads)
        self.assertEqual(self.reel_updates(), [("id=eq.r1&version=eq.3", {"music_path": "music/r1/v3.flac", "attempts": 0, "claimed_at": None})])

    def test_missing_models_fail_with_the_file_names(self):
        bed = self.run_music(missing=["acestep.safetensors"])
        bed.assert_not_called()
        self.assertIn("acestep.safetensors", self.reel_updates()[0][1]["error"])

    def test_stale_music_is_removed(self):
        self.supa.zero = {"name_reels"}
        self.run_music()
        self.assertEqual(self.supa.removed, ["music/r1/v3.flac"])
        self.assertEqual(self.reel_updates()[-1], ("id=eq.r1", {"claimed_at": None}))


class RenderTest(Base):
    def setUp(self):
        super().setUp()
        self.supa.rows["settings"] = [{"handle": "@unique_names"}]
        self.made = []
        buf = io.BytesIO()
        Image.new("RGB", (1080, 1920), (1, 2, 3)).save(buf, "JPEG")
        for i in range(3):
            self.supa.uploads["photos/r1/s%d.jpg" % i] = buf.getvalue()
            self.supa.uploads["voice/r1/s%d.mp3" % i] = b"mp3"
        self.supa.uploads["music/r1/v3.flac"] = b"flac"
        self.supa.uploads["music/r1/v2.flac"] = b"old"         # music made for an older version of the reel

        def fake_make(slides, wavs, music, style, handle, out, log=print):
            self.made.append((slides, wavs, music, handle, out))
            with open(out, "wb") as f:
                f.write(b"mp4")
            return 12.345
        p = mock.patch("name_reels.reel_video.make_reel", fake_make)
        p.start()
        self.addCleanup(p.stop)
        self.bed_seconds = mock.Mock(return_value=999.0)      # the music bed's length (reel_mix.audio_seconds)
        p = mock.patch("name_reels.reel_mix.audio_seconds", self.bed_seconds)
        p.start()
        self.addCleanup(p.stop)

    def slides(self, **lines):
        """hook / closing slides; lines may give them (name, meaning), as reels made since 2026-12-07 have."""
        return [slide(i, k, photo_path="photos/r1/s%d.jpg" % i, voice_path="voice/r1/s%d.mp3" % i,
                      **(dict(zip(("name", "meaning"), lines[k])) if k in lines else {}))
                for i, k in enumerate(("hook", "name", "closing"))]

    def test_render_draws_the_hook_and_closing_slides_two_lines(self):
        self.steps.run({"step": "render", "reel": reel(music_path="music/r1/v3.flac"),
                        "slides": self.slides(hook=("Biblical", "names for your baby boy"),
                                              closing=("Want more baby names?", "Please follow us."))})
        media = self.made[0][0]
        self.assertEqual([(m.kind, m.title, m.meaning) for m in media],
                         [("hook", "Biblical", "names for your baby boy"), ("name", "Arlo", "peak"),
                          ("closing", "Want more baby names?", "Please follow us.")])

    def test_render_builds_the_slides_and_saves_the_video(self):
        # an older reel (its hook / closing slides have no lines): the reel title and the follow line, one block each
        self.steps.run({"step": "render", "reel": reel(music_path="music/r1/v3.flac", title="Unique: baby names?"),
                        "slides": self.slides()})
        media, wavs, music, handle, out = self.made[0]
        self.assertEqual([(m.kind, m.title, m.meaning) for m in media],
                         [("hook", "Unique: baby names?", ""), ("name", "Arlo", "peak"),
                          ("closing", "Follow for more baby names.", "")])
        self.assertNotIn("AR-lo", [m.title for m in media])       # say_as is never drawn
        self.assertEqual(music, b"flac")
        self.bed_seconds.assert_called_once_with(b"flac")
        self.assertEqual(handle, "@unique_names")
        self.assertEqual(os.path.dirname(out), os.path.join(self.root, "out", "Reels"))
        self.assertTrue(out.endswith("Unique baby names r1.mp4"))
        self.assertTrue(os.path.basename(out).startswith(datetime.date.today().isoformat()))
        self.assertEqual(self.supa.uploads["video/r1/v3.mp4"], b"mp4")
        (match, values), = self.reel_updates()
        self.assertEqual(match, "id=eq.r1&version=eq.3")
        self.assertEqual(values, {"video_path": "video/r1/v3.mp4", "video_seconds": 12.35, "pc_path": out, "status": "ready",
                                  "error": None, "attempts": 0, "claimed_at": None})

    def test_the_pc_copy_has_the_first_8_characters_of_the_reel_id(self):
        # two reels with the same title made the same day never overwrite each other
        rid = "0a1b2c3d-1111-4222-8333-444455556666"
        for k in list(self.supa.uploads):
            self.supa.uploads[k.replace("/r1/", "/%s/" % rid)] = self.supa.uploads[k]
        slides = [dict(s, photo_path=s["photo_path"].replace("r1", rid), voice_path=s["voice_path"].replace("r1", rid))
                  for s in self.slides()]
        self.steps.run({"step": "render", "reel": reel(id=rid, music_path="music/%s/v3.flac" % rid), "slides": slides})
        out = self.made[0][4]
        self.assertEqual(os.path.basename(out), "%s Unique baby girl names 0a1b2c3d.mp4" % datetime.date.today().isoformat())

    def test_the_handle_is_the_pages_own_like_the_cards(self):
        self.supa.rows["settings"] = [{"handle": "@namenest"}]
        self.steps.run({"step": "render", "reel": reel(music_path="music/r1/v3.flac"), "slides": self.slides()})
        self.assertEqual(self.made[0][3], "@namenest")
        self.supa.rows["settings"] = [{}]                      # a row without one: the column's default, like the cards
        self.steps.run({"step": "render", "reel": reel(music_path="music/r1/v3.flac"), "slides": self.slides()})
        self.assertEqual(self.made[1][3], "@unique_names")

    def test_music_shorter_than_the_reel_is_made_again_first(self):
        # a swap or a say-as made the lines longer after the music: drop it (version-guarded), remove its file after the
        # save, and do not render; the next claim makes new music, then renders
        self.bed_seconds.return_value = 5.0
        self.assertTrue(self.steps.run({"step": "render", "reel": reel(music_path="music/r1/v2.flac"), "slides": self.slides()}))
        self.assertEqual(self.made, [])
        self.assertEqual(self.reel_updates(), [("id=eq.r1&version=eq.3", {"music_path": None, "attempts": 0, "claimed_at": None})])
        self.assertEqual(self.supa.removed, ["music/r1/v2.flac"])
        self.assertEqual([u for u in self.supa.uploads if u.startswith("video/")], [])

    def test_music_as_long_as_the_reel_is_used(self):
        from reel_video import SlideMedia, timeline
        total = timeline([SlideMedia(k, None, "", "", 1.5) for k in ("hook", "name", "closing")])[1]
        self.bed_seconds.return_value = total
        self.steps.run({"step": "render", "reel": reel(music_path="music/r1/v2.flac"), "slides": self.slides()})
        self.assertEqual(len(self.made), 1)
        self.assertEqual(self.supa.removed, [])

    def test_short_music_made_for_this_version_is_used_padded(self):
        # asking again would make the same short bed forever
        self.bed_seconds.return_value = 5.0
        self.steps.run({"step": "render", "reel": reel(music_path="music/r1/v3.flac"), "slides": self.slides()})
        self.assertEqual(len(self.made), 1)
        self.assertEqual(self.supa.removed, [])
        self.assertTrue(any("its end is silent" in m for m in self.logs))

    def test_music_of_unknown_length_is_used(self):
        self.bed_seconds.return_value = None
        self.steps.run({"step": "render", "reel": reel(music_path="music/r1/v2.flac"), "slides": self.slides()})
        self.assertEqual(len(self.made), 1)

    def test_short_music_on_a_stale_reel_keeps_its_file(self):
        self.supa.zero = {"name_reels"}
        self.bed_seconds.return_value = 5.0
        self.steps.run({"step": "render", "reel": reel(music_path="music/r1/v2.flac"), "slides": self.slides()})
        self.assertEqual(self.made, [])
        self.assertEqual(self.supa.removed, [])
        self.assertEqual(self.reel_updates()[-1], ("id=eq.r1", {"claimed_at": None}))

    def test_stale_render_removes_the_video(self):
        self.supa.zero = {"name_reels"}
        self.steps.run({"step": "render", "reel": reel(music_path="music/r1/v3.flac"), "slides": self.slides()})
        self.assertEqual(self.supa.removed, ["video/r1/v3.mp4"])
        self.assertEqual(self.reel_updates()[-1], ("id=eq.r1", {"claimed_at": None}))

    def test_a_missing_photo_is_a_plain_error(self):
        s = self.slides()
        s[1]["photo_path"] = None
        self.steps.run({"step": "render", "reel": reel(), "slides": s})
        self.assertIn("missing", self.reel_updates()[0][1]["error"])


class FailureTest(Base):
    def boom(self, attempts, exc):
        self.steps.eleven = mock.Mock()
        self.steps.eleven.speak.side_effect = exc
        self.steps.run({"step": "voice", "reel": reel(attempts=attempts), "slides": [slide(1)]})
        return self.reel_updates()[-1]

    def test_tries_one_and_two_keep_the_reel_making(self):
        for n in (1, 2):
            match, v = self.boom(n, JobError("ElevenLabs: out of credits. Top up, then press Try again."))
            self.assertEqual(match, "id=eq.r1&version=eq.3")
            self.assertEqual(v, {"error": "ElevenLabs: out of credits. Top up, then press Try again.", "claimed_at": None})

    def test_the_third_try_needs_attention(self):
        _m, v = self.boom(3, JobError("nope"))
        self.assertEqual(v, {"error": "nope", "claimed_at": None, "status": "attention"})

    def test_an_unexpected_error_is_worded_like_the_cards(self):
        _m, v = self.boom(1, ValueError("bad thing"))
        self.assertEqual(v["error"], "Something went wrong on your PC: bad thing")

    def test_the_message_is_cut_at_300(self):
        _m, v = self.boom(1, JobError("x" * 500))
        self.assertEqual(len(v["error"]), 300)

    def test_a_stale_failure_clears_the_claim(self):
        self.supa.zero = {"name_reels"}
        self.boom(1, JobError("nope"))
        self.assertEqual(self.reel_updates()[-1], ("id=eq.r1", {"claimed_at": None}))

    def test_an_unknown_step_is_skipped(self):
        self.assertFalse(self.steps.run({"step": "dance", "reel": reel(), "slides": []}))
        self.assertEqual(self.supa.updates, [])


class CleanupTest(Base):
    NOW = datetime.datetime(2026, 12, 10, 12, 0, tzinfo=datetime.timezone.utc)

    def setUp(self):
        super().setUp()
        self.clock = mock.Mock(return_value=1000.0)
        p = mock.patch("name_reels.time.time", self.clock)
        p.start()
        self.addCleanup(p.stop)
        self.supa.rows["name_reels"] = [{"id": "r1", "video_path": "video/r1/v3.mp4", "music_path": "music/r1/v3.flac",
                                         "name_reel_slides": [
                                             {"kind": "hook", "photo_path": "photos/r1/s0.jpg", "voice_path": "voice/r1/s0.mp3"},
                                             {"kind": "name", "photo_path": "photos/r1/s1.jpg", "voice_path": "voice/r1/s1.mp3"},
                                             {"kind": "closing", "photo_path": None, "voice_path": "voice/r1/s2.mp3"}]}]

    def test_it_selects_the_right_reels_and_removes_the_right_files(self):
        self.assertEqual(self.steps.cleanup_due(self.NOW), 1)
        table, query = self.supa.selects[0]
        self.assertEqual(table, "name_reels")
        cut = "2026-12-08T12%3A00%3A00%2B00%3A00"
        for part in ("video_path=not.is.null", "files_removed_at=is.null",
                     "or=(and(fb_state.eq.published,fb_attempt_at.lt.%s),and(fb_state.eq.scheduled,fb_scheduled_for.lt.%s))" % (cut, cut)):
            self.assertIn(part, query)
        # A scheduled reel is judged by when it goes live, never by when it was scheduled (fb_attempt_at): one scheduled
        # 10 days ahead, 3 days ago, is kept; and it stays one request.
        self.assertNotIn("fb_state=in.", query)
        self.assertNotIn("fb_state.eq.scheduled,fb_attempt_at", query)
        self.assertEqual(len(self.supa.selects), 1)
        self.assertEqual(sorted(self.supa.removed), sorted([
            "video/r1/v3.mp4", "music/r1/v3.flac", "voice/r1/s0.mp3", "voice/r1/s1.mp3", "voice/r1/s2.mp3", "photos/r1/s1.jpg"]))
        self.assertNotIn("photos/r1/s0.jpg", self.supa.removed)       # the hook's photo stays
        self.assertEqual(self.supa.updates, [("name_reels", "id=eq.r1", {
            "video_path": None, "music_path": None, "files_removed_at": self.NOW.isoformat()})])

    def test_it_runs_at_most_once_an_hour(self):
        self.steps.cleanup_due(self.NOW)
        self.clock.return_value += 3599
        self.assertEqual(self.steps.cleanup_due(self.NOW), 0)
        self.assertEqual(len(self.supa.selects), 1)
        self.clock.return_value += 2
        self.steps.cleanup_due(self.NOW)
        self.assertEqual(len(self.supa.selects), 2)


class RunnerRoutingTest(unittest.TestCase):
    def test_reel_goes_to_the_steps_and_unknown_kinds_are_still_skipped(self):
        from test_jobs import FakeRenderer as JobsRenderer
        from test_one_claim import OneClaimSupa
        root = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, root, True)
        logs, supa, seen = [], OneClaimSupa(), []

        class Steps:
            def run(self, job):
                seen.append((job, runner.busy, runner.current))
                return True

            def cleanup_due(self, now=None):
                seen.append("cleanup")
                return 0
        runner = jobs.Runner(supa, JobsRenderer(), os.path.join(root, "o"), os.path.join(root, "c"), log=logs.append, reels=Steps())
        job = {"step": "voice", "reel": {"id": "r1"}, "slides": []}
        supa.claims = [{"kind": "reel", "job": job}, {"kind": "clip", "job": {}}]
        self.assertTrue(runner.tick())
        self.assertEqual(seen, [(job, True, "r1")])           # busy, with the reel shown as current, while it ran
        self.assertFalse((runner.busy, runner.current) != (False, None))
        self.assertFalse(runner.tick())
        self.assertTrue(any("unknown job kind" in m and "clip" in m for m in logs))
        self.assertEqual(seen[-1], "cleanup")                  # an idle poll asks the cleanup (which limits itself)

    def test_a_reel_without_steps_is_skipped(self):
        from test_jobs import FakeRenderer as JobsRenderer
        from test_one_claim import OneClaimSupa
        root = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, root, True)
        supa = OneClaimSupa()
        supa.claims = [{"kind": "reel", "job": {"step": "voice", "reel": {"id": "r1"}}}]
        runner = jobs.Runner(supa, JobsRenderer(), os.path.join(root, "o"), os.path.join(root, "c"), log=lambda m: None)
        self.assertFalse(runner.tick())


if __name__ == "__main__":
    unittest.main()
