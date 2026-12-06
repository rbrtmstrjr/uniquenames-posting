# Name reel pictures: the timeline, the text layer, single frames, the encode (real ffmpeg, no network).
#   python -m unittest test_reel_video -v
import io
import os
import re
import subprocess
import tempfile
import unittest
import wave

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


def band_alpha(img, y0=0.35, y1=0.65):
    a = np.asarray(img.getchannel("A"))
    return int(a[int(rv.H * y0):int(rv.H * y1)].sum())


class TimelineTest(unittest.TestCase):
    def test_starts_overlap_by_the_transition(self):
        slides = [slide("hook", "Hook", seconds=2.0), slide(seconds=1.5), slide(seconds=1.5)]
        segs, total = rv.timeline(slides)
        self.assertAlmostEqual(segs[0].start, 0.0)
        self.assertAlmostEqual(segs[0].end, 0.3 + 2.0 + 0.6 + 0.4)
        self.assertAlmostEqual(segs[1].start, 2.0 + 0.3 + 0.6)
        self.assertAlmostEqual(segs[1].end, segs[1].start + 1.5 + 0.6 + 0.4)
        self.assertAlmostEqual(segs[2].start, segs[1].end - 0.4)

    def test_total_has_the_music_tail(self):
        slides = [slide("hook", "Hook", seconds=2.0), slide(seconds=1.5), slide("closing", "Follow", seconds=1.0)]
        segs, total = rv.timeline(slides)
        self.assertAlmostEqual(total, segs[-1].end)
        self.assertAlmostEqual(segs[-1].end, segs[-1].start + 1.0 + 0.6 + 0.4 + 2.0)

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
        self.assertGreaterEqual(ys.min(), 0.35 * rv.H)
        self.assertLessEqual(ys.max(), 0.75 * rv.H)
        # the name and meaning (everything but the handle row) end by 65%
        body = a[:int(0.655 * rv.H)]
        self.assertEqual(int(a[int(0.655 * rv.H):int(0.665 * rv.H)].max()), 0)  # a gap before the handle row
        self.assertGreater(int(body.sum()), 0)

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

        def lum(t):
            f = rv.frame_at(t, segs, slides, layers, srcs)
            return np.asarray(f.crop((0, int(.35 * rv.H), int(.88 * rv.W), int(.65 * rv.H)))).astype(int).max()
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
