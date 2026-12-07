# Name reel pictures: the timeline, the text layer, single frames, the encode (real ffmpeg, no network).
#   python -m unittest test_reel_video -v
import io
import os
import re
import subprocess
import tempfile
import threading
import time
import unittest
import wave
from unittest import mock

import imageio_ffmpeg
import numpy as np
from PIL import Image

import reel_video as rv
from render import JobError, text_style

STYLE = text_style({})


def slide(kind="name", title="Marigold", meaning="a bright golden flower", seconds=1.5, color=(40, 90, 160)):
    return rv.SlideMedia(kind, Image.new("RGB", (1080, 1920), color), title, meaning if kind == "name" else "", seconds)


def sources_for(slides):
    return [rv.prepare_source(s.photo) for s in slides]


def band_alpha(img, y0=rv.TEXT_BAND[0], y1=rv.TEXT_BAND[1]):
    a = np.asarray(img.getchannel("A"))
    return int(a[int(rv.H * y0):int(rv.H * y1)].sum())


class TimelineTest(unittest.TestCase):
    def test_starts_overlap_by_the_transition(self):
        slides = [slide("hook", "Hook", seconds=2.0), slide(seconds=2.6), slide(seconds=2.6)]
        segs, total = rv.timeline(slides)
        self.assertAlmostEqual(segs[0].start, 0.0)
        self.assertAlmostEqual(segs[0].end, 0.3 + 2.0 + 0.6 + 0.4)
        self.assertAlmostEqual(segs[1].start, 2.0 + 0.3 + 0.6)
        self.assertAlmostEqual(segs[1].end, segs[1].start + 2.6 + 0.6 + 0.4)  # a voice longer than the hold sets the length
        self.assertAlmostEqual(segs[2].start, segs[1].end - 0.4)

    def test_total_has_the_music_tail(self):
        slides = [slide("hook", "Hook", seconds=2.0), slide(seconds=1.5), slide("closing", "Follow", seconds=1.0)]
        segs, total = rv.timeline(slides)
        self.assertAlmostEqual(total, segs[-1].end)
        self.assertAlmostEqual(segs[-1].end, segs[-1].start + 1.0 + 0.6 + 0.4 + 2.0)

    def test_a_name_slide_shows_at_least_the_hold(self):
        # a short name line (just the name): the slide stays up 3 s so the meaning can be read
        segs, _ = rv.timeline([slide("hook", "Hook", seconds=2.0), slide(seconds=0.8), slide("closing", "Follow", seconds=0.5)])
        self.assertAlmostEqual(segs[1].end - segs[1].start, 3.0 + 0.4)
        # the hook and the closing slide are not held: voice + pad + transition (+ the tail on the last)
        self.assertAlmostEqual(segs[2].end - segs[2].start, 0.5 + 0.6 + 0.4 + 2.0)

    def test_many_names_share_the_budget_and_stay_under_the_cap(self):
        for n, hold in ((15, 3.0), (24, 3.0), (30, 2.4)):
            slides = [slide("hook", "Unique baby girl names that start with S", seconds=2.8)]
            slides += [slide(seconds=0.9) for _ in range(n)]
            slides += [slide("closing", "Follow for more names you will not hear everywhere.", seconds=3.0)]
            self.assertAlmostEqual(rv.name_hold(slides), hold)
            segs, total = rv.timeline(slides)
            self.assertLess(total, rv.MAX_SECONDS, n)
            self.assertAlmostEqual(segs[1].end - segs[1].start, hold + 0.4)

    def test_voice_at(self):
        segs, _ = rv.timeline([slide("hook", "Hook", seconds=2.0), slide(seconds=1.5)])
        self.assertAlmostEqual(segs[0].voice_at, 0.3)
        self.assertAlmostEqual(segs[1].voice_at, segs[1].start)

    def test_transitions_rotate(self):
        segs, _ = rv.timeline([slide(seconds=1.0) for _ in range(5)])
        self.assertEqual([s.transition_in for s in segs], [None, "crossfade", "swipe_up", "zoom_through", "crossfade"])
        self.assertEqual([s.index for s in segs], [0, 1, 2, 3, 4])

    def test_over_the_cap_raises(self):
        with self.assertRaises(JobError) as cm:
            rv.timeline([slide("hook", "Hook", seconds=85.1)])
        self.assertIn("85", str(cm.exception))
        # the names per reel come from Settings, so the way out on one reel is a shorter name
        self.assertTrue(str(cm.exception).endswith("at most 85 seconds. Swap a long name for a shorter one."))


class TextLayerTest(unittest.TestCase):
    def test_long_name_stays_in_the_safe_band(self):
        s = slide(title="Maximilienne-Alexandrine", meaning="a very long meaning that wraps over several lines of text here")
        layer = rv.text_layer(s, STYLE, "@uniquenames")
        self.assertEqual(layer.size, (rv.W, rv.H))
        self.assertEqual(layer.mode, "RGBA")
        a = np.asarray(layer.getchannel("A"))
        ys, xs = np.nonzero(a > 8)
        self.assertGreater(len(xs), 0)
        self.assertLess(xs.max(), 0.88 * rv.W)
        self.assertGreaterEqual(ys.min(), 0.14 * rv.H)   # under the platform's top bar (12%)
        self.assertLessEqual(ys.max(), 0.40 * rv.H)      # the handle included: the lower part stays clear for the child
        # the name and meaning sit in 14-33%, and the handle row starts under them
        base, title, meaning = rv.text_layers(s, STYLE, "@uniquenames")
        tm = np.asarray(Image.alpha_composite(title.full(), meaning.full()).getchannel("A"))
        tys = np.nonzero(tm > 8)[0]
        self.assertGreaterEqual(tys.min(), 0.14 * rv.H)
        self.assertLessEqual(tys.max(), 0.33 * rv.H)
        hys = np.nonzero(np.asarray(base.full().getchannel("A")) > 8)[0]
        self.assertGreater(hys.min(), tys.max())
        self.assertEqual(int(a[int(0.45 * rv.H):].max()), 0)  # nothing on the lower half

    def test_hook_and_closing_have_text_in_the_band(self):
        for kind, title in (("hook", "Unique baby girl names that start with S"), ("closing", "Follow for more baby names.")):
            layer = rv.text_layer(slide(kind, title), STYLE, "@x")
            self.assertGreater(band_alpha(layer), 0)


class FrameAtTest(unittest.TestCase):
    def setUp(self):
        self.slides = [slide("hook", "Unique baby girl names", seconds=1.0, color=(30, 30, 30)),
                       slide(seconds=1.5, color=(220, 220, 220)), slide(seconds=1.5, color=(120, 60, 60)),
                       slide(seconds=1.5, color=(60, 120, 60)), slide("closing", "Follow", seconds=1.0, color=(10, 10, 90))]
        self.segs, self.total = rv.timeline(self.slides)
        self.layers = [rv.text_layers(s, STYLE, "@uniquenames") for s in self.slides]
        self.sources = sources_for(self.slides)

    def frame(self, t):
        return rv.frame_at(t, self.segs, self.slides, self.layers, self.sources)

    def test_size_and_mode(self):
        f = self.frame(0.5)
        self.assertEqual(f.size, (1080, 1920))
        self.assertEqual(f.mode, "RGB")
        self.assertEqual(self.frame(self.total + 5).size, (1080, 1920))  # clamps past the end

    def test_reveal_timing(self):
        self.assertEqual(rv.reveal_alpha(1.99, 2.0), 0.0)
        self.assertEqual(rv.reveal_alpha(2.5, 2.0), 1.0)
        self.assertEqual(rv.reveal_alpha(2.2, 2.3), 0.0)
        self.assertTrue(0.0 < rv.reveal_alpha(2.15, 2.0) < 1.0)

    def test_name_pixels_absent_then_present(self):
        # a single name slide (no neighbours) so the frame is only photo + text
        slides = [slide(seconds=1.5, color=(20, 20, 20))]
        segs, _ = rv.timeline(slides)
        layers = [rv.text_layers(slides[0], STYLE, "@uniquenames")]
        srcs = sources_for(slides)
        at = segs[0].voice_at

        title = layers[0][1]   # the title's own rows (the handle row under it is always shown)
        y0, y1 = title.xy[1], title.xy[1] + title.rgb.size[1]

        def lum(t):
            f = rv.frame_at(t, segs, slides, layers, srcs)
            return np.asarray(f.crop((0, y0, int(.88 * rv.W), y1))).astype(int).max()
        self.assertLess(lum(at - 0.01), 40)     # only the dark photo
        self.assertGreater(lum(at + 0.5), 200)  # white text

    def test_crossfade_is_a_blend(self):
        seg = self.segs[1]
        self.assertEqual(seg.transition_in, "crossfade")
        m = np.asarray(self.frame(seg.start + rv.TRANSITION / 2)).mean()
        self.assertTrue(np.asarray(self.sources[0]).mean() < m < np.asarray(self.sources[1]).mean())

    def test_swipe_up_moves_both(self):
        seg = self.segs[2]
        self.assertEqual(seg.transition_in, "swipe_up")
        f = np.asarray(self.frame(seg.start + rv.TRANSITION / 2))
        # halfway: the top half still shows the outgoing slide (light grey slide 1's colour) and the bottom the incoming
        top, bottom = f[100, 10], f[rv.H - 100, 10]
        self.assertTrue(abs(int(top[0]) - 220) < 25 or abs(int(top[0]) - 120) < 25)
        self.assertNotEqual(tuple(top), tuple(bottom))

    def test_zoom_through_between_the_two(self):
        seg = self.segs[3]
        self.assertEqual(seg.transition_in, "zoom_through")
        m = np.asarray(self.frame(seg.start + rv.TRANSITION / 2)).mean()
        a, b = np.asarray(self.sources[2]).mean(), np.asarray(self.sources[3]).mean()
        self.assertTrue(min(a, b) - 5 < m < max(a, b) + 5)

    def test_zoom_alternates(self):
        self.assertAlmostEqual(rv.zoom_at(0, 0.0), 1.0)
        self.assertAlmostEqual(rv.zoom_at(0, 1.0), 1.06)
        self.assertAlmostEqual(rv.zoom_at(1, 0.0), 1.06)
        self.assertAlmostEqual(rv.zoom_at(1, 1.0), 1.0)


def ffmpeg_info(path):
    r = subprocess.run([imageio_ffmpeg.get_ffmpeg_exe(), "-hide_banner", "-i", path], capture_output=True)
    return r.stderr.decode("utf-8", "replace")


def silence(seconds, rate=48000):
    buf = io.BytesIO()
    with wave.open(buf, "wb") as w:
        w.setnchannels(2)
        w.setsampwidth(2)
        w.setframerate(rate)
        w.writeframes(b"\x00\x00" * 2 * int(rate * seconds))
    return buf.getvalue()


class EncodeTest(unittest.TestCase):
    def test_encode_makes_a_vertical_h264_aac_mp4(self):
        with tempfile.TemporaryDirectory() as d:
            wav, out = os.path.join(d, "a.wav"), os.path.join(d, "out.mp4")
            with open(wav, "wb") as f:
                f.write(silence(0.5))
            frames = (Image.new("RGB", (rv.W, rv.H), (i * 15, 80, 120)) for i in range(15))
            rv.encode(frames, wav, out)
            info = ffmpeg_info(out)
            self.assertRegex(info, r"Video: h264.*yuv420p")
            self.assertIn("1080x1920", info)
            self.assertRegex(info, r"Audio: aac")
            self.assertEqual(sorted(os.listdir(d)), ["a.wav", "out.mp4"])  # no .part left behind

    def test_failed_encode_leaves_nothing(self):
        with tempfile.TemporaryDirectory() as d:
            wav, out = os.path.join(d, "a.wav"), os.path.join(d, "out.mp4")
            with open(wav, "wb") as f:
                f.write(silence(0.2))

            def bad():
                yield Image.new("RGB", (rv.W, rv.H))
                raise RuntimeError("boom")
            with self.assertRaises(RuntimeError):
                rv.encode(bad(), wav, out)
            self.assertEqual(sorted(os.listdir(d)), ["a.wav"])


class EncodeFailureTest(unittest.TestCase):
    def test_ffmpeg_quitting_early_is_a_plain_error_and_leaves_no_part(self):
        with tempfile.TemporaryDirectory() as d:
            out = os.path.join(d, "out.mp4")
            frames = (Image.new("RGB", (rv.W, rv.H)) for _ in range(300))
            with self.assertRaises(JobError) as cm:
                rv.encode(frames, os.path.join(d, "missing.wav"), out)
            self.assertIn("ffmpeg couldn't make the video", str(cm.exception))
            self.assertEqual(os.listdir(d), [])


class FakeStdin:
    """ffmpeg's stdin: 'ok' takes every frame, 'stall' blocks in write until the process is killed, 'broken' takes one
    frame and then fails like a pipe ffmpeg stopped reading."""

    def __init__(self, mode):
        self.mode, self.frames, self.closed = mode, 0, False
        self.killed = threading.Event()

    def write(self, data):
        if self.mode == "stall":
            self.killed.wait(30)
            raise OSError(22, "Invalid argument")
        if self.mode == "broken" and self.frames >= 1:
            raise BrokenPipeError(32, "Broken pipe")
        self.frames += 1

    def close(self):
        self.closed = True


class FakeProc:
    """A Popen stand-in: makes the .part like ffmpeg would, exits with `code` (or -9 once killed)."""

    def __init__(self, mode, code=0):
        self.stdin, self.code, self.killed, self.returncode = FakeStdin(mode), code, False, None
        self.args = None

    def __call__(self, cmd, **kw):
        self.args = cmd
        with open(cmd[-1], "wb") as f:
            f.write(b"partial")
        return self

    def poll(self):
        return self.returncode

    def wait(self, timeout=None):
        self.returncode = -9 if self.killed else self.code
        return self.returncode

    def kill(self):
        self.killed = True
        self.stdin.killed.set()


class EncodeWatchdogTest(unittest.TestCase):
    def run_encode(self, proc, n=3, wait=0.6):
        d = tempfile.mkdtemp()
        self.addCleanup(lambda: __import__("shutil").rmtree(d, True))
        out = os.path.join(d, "out.mp4")
        frames = (Image.new("RGB", (rv.W, rv.H)) for _ in range(n))
        with mock.patch.object(rv.subprocess, "Popen", proc), mock.patch.object(rv, "ENCODE_WAIT", wait):
            t0 = time.monotonic()
            try:
                rv.encode(frames, "a.wav", out)
                err = None
            except JobError as e:
                err = e
        return d, err, time.monotonic() - t0

    def test_a_stalled_ffmpeg_is_killed_and_the_part_removed(self):
        proc = FakeProc("stall")
        d, err, took = self.run_encode(proc, n=20)
        self.assertIsNotNone(err)
        self.assertTrue(str(err).startswith("ffmpeg couldn't make the video: it stopped taking frames"))
        self.assertTrue(proc.killed)
        self.assertLess(took, 10)                       # the worker thread is not hung
        self.assertEqual(os.listdir(d), [])             # no .part, no mp4

    def test_a_failed_write_is_an_error_even_if_ffmpeg_exits_0(self):
        proc = FakeProc("broken", code=0)
        d, err, _ = self.run_encode(proc, n=5)
        self.assertIsNotNone(err)
        self.assertIn("ffmpeg couldn't make the video", str(err))
        self.assertIn("cut short", str(err))
        self.assertEqual(os.listdir(d), [])

    def test_a_failed_write_with_an_ffmpeg_error_says_so(self):
        proc = FakeProc("broken", code=1)
        d, err, _ = self.run_encode(proc, n=5)
        self.assertTrue(str(err).startswith("ffmpeg couldn't make the video: "))
        self.assertEqual(os.listdir(d), [])

    def test_every_frame_written_and_exit_0_renames_the_part(self):
        proc = FakeProc("ok")
        d, err, _ = self.run_encode(proc, n=7)
        self.assertIsNone(err)
        self.assertEqual(proc.stdin.frames, 7)
        self.assertTrue(proc.stdin.closed)
        self.assertEqual(os.listdir(d), ["out.mp4"])

    def test_a_frame_error_stops_ffmpeg_and_removes_the_part(self):
        proc = FakeProc("ok")
        d = tempfile.mkdtemp()
        self.addCleanup(lambda: __import__("shutil").rmtree(d, True))

        def frames():
            yield Image.new("RGB", (rv.W, rv.H))
            raise RuntimeError("boom")
        with mock.patch.object(rv.subprocess, "Popen", proc):
            with self.assertRaises(RuntimeError):
                rv.encode(frames(), "a.wav", os.path.join(d, "out.mp4"))
        self.assertTrue(proc.killed)
        self.assertEqual(os.listdir(d), [])


class LazySourcesTest(unittest.TestCase):
    def test_makes_each_source_once_and_keeps_only_the_last_few(self):
        slides = [slide(color=(i * 10, 0, 0)) for i in range(7)]
        made = []
        real = rv.prepare_source
        try:
            rv.prepare_source = lambda photo: made.append(photo) or real(photo)
            src = rv.LazySources(slides)
            first = src[0]
            self.assertIs(src[0], first)
            self.assertEqual(len(made), 1)
            self.assertEqual(first.size, (rv.SRC_W, rv.SRC_H))
            for i in range(1, 7):
                src[i]
            self.assertEqual(list(src.made), [3, 4, 5, 6])
            src[0]
            self.assertEqual(len(made), 8)  # slide 0 was dropped, so it is made again
        finally:
            rv.prepare_source = real


class RenderReelTest(unittest.TestCase):
    def test_render_reel_small(self):
        slides = [slide("hook", "Unique baby names", seconds=0.3), slide(seconds=0.3), slide("closing", "Follow", seconds=0.2)]
        segs, total = rv.timeline(slides)
        with tempfile.TemporaryDirectory() as d:
            out = os.path.join(d, "r.mp4")
            logs = []
            got = rv.render_reel(slides, STYLE, "@uniquenames", silence(total), out, log=logs.append)
            self.assertAlmostEqual(got, total)
            self.assertTrue(os.path.exists(out))
            m = re.search(r"Duration: (\d+):(\d+):([\d.]+)", ffmpeg_info(out))
            secs = int(m.group(1)) * 3600 + int(m.group(2)) * 60 + float(m.group(3))
            self.assertAlmostEqual(secs, total, delta=0.2)

    def test_render_reel_refuses_over_cap(self):
        with self.assertRaises(JobError):
            rv.render_reel([slide("hook", "H", seconds=90.0)], STYLE, "@x", b"", os.path.join(tempfile.gettempdir(), "x.mp4"))


class LookTestImportTest(unittest.TestCase):
    def test_script_imports(self):
        import reel_look_test  # noqa: F401
        self.assertTrue(callable(reel_look_test.main))


if __name__ == "__main__":
    unittest.main()
