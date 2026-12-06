# Name reel sound: the voice track, the whoosh and the mastered mix (real ffmpeg, no network).
import io
import math
import os
import re
import subprocess
import tempfile
import unittest
import wave

import numpy as np
import imageio_ffmpeg

import reel_mix as rm

FFMPEG = imageio_ffmpeg.get_ffmpeg_exe()
RATE = 48000


def tone_wav(seconds, freq=220, amp=8000, rate=RATE):
    t = np.arange(int(rate * seconds)) / rate
    return rm._wav_bytes((amp * np.sin(2 * math.pi * freq * t)))


def read(wav):
    with wave.open(io.BytesIO(wav), "rb") as w:
        data = np.frombuffer(w.readframes(w.getnframes()), dtype="<i2").astype(float)
        return w.getframerate(), w.getnchannels(), w.getnframes(), data


class VoiceTrackTest(unittest.TestCase):
    def test_places_a_line(self):
        rate, ch, frames, d = read(rm.voice_track([(2.0, tone_wav(1.0))], 5.0))
        self.assertEqual((rate, ch), (RATE, 1))
        self.assertAlmostEqual(frames, 5 * RATE, delta=1024)
        self.assertEqual(np.abs(d[:int(1.95 * RATE)]).max(), 0)
        self.assertGreater(np.abs(d[int(2.1 * RATE):int(2.2 * RATE)]).max(), 1000)
        self.assertEqual(np.abs(d[int(3.05 * RATE):]).max(), 0)

    def test_cuts_a_line_at_the_end(self):
        _, _, frames, d = read(rm.voice_track([(4.5, tone_wav(2.0))], 5.0))
        self.assertEqual(frames, 5 * RATE)


class WhooshTest(unittest.TestCase):
    def test_half_second_not_silent(self):
        rate, ch, frames, d = read(rm.whoosh_wav())
        self.assertEqual(rate, RATE)
        self.assertAlmostEqual(frames / RATE, 0.5, delta=0.05)
        self.assertGreater(np.abs(d).max(), 1000)


def lufs(wav):
    with tempfile.TemporaryDirectory() as d:
        path = os.path.join(d, "a.wav")
        with open(path, "wb") as f:
            f.write(wav)
        r = subprocess.run([FFMPEG, "-nostdin", "-hide_banner", "-i", path, "-af", "ebur128=peak=true", "-f", "null", "-"],
                           capture_output=True, timeout=120)
    text = r.stderr.decode("utf-8", "replace")
    summary = text[text.rindex("Summary:"):]
    return float(re.search(r"I:\s+(-?[\d.]+) LUFS", summary).group(1)), float(re.search(r"Peak:\s+(-?[\d.]+) dBFS", summary).group(1))


class MixTest(unittest.TestCase):
    def make_music(self, d, seconds):
        path = os.path.join(d, "bed.flac")
        subprocess.run([FFMPEG, "-y", "-v", "error", "-f", "lavfi", "-i",
                        "anoisesrc=color=pink:sample_rate=48000:duration=%d:amplitude=0.5" % seconds, "-ac", "2", path],
                       check=True, timeout=60)
        with open(path, "rb") as f:
            return f.read()

    def test_mix_is_mastered(self):
        total = 8.0
        voice = rm.voice_track([(1.0, tone_wav(2.5, 300)), (4.0, tone_wav(2.0, 250))], total)
        with tempfile.TemporaryDirectory() as d:
            out = rm.mix(voice, self.make_music(d, 10), [0.0, 3.0, 6.0], total, os.path.join(d, "work"))
        rate, ch, frames, _ = read(out)
        self.assertEqual((rate, ch), (RATE, 2))
        self.assertAlmostEqual(frames / RATE, total, delta=1 / 30.0)
        i, peak = lufs(out)
        self.assertAlmostEqual(i, -14.0, delta=1.0)
        self.assertLessEqual(peak, -1.4)

    def test_voice_and_whooshes_only(self):
        voice = rm.voice_track([(0.5, tone_wav(2.0))], 4.0)
        with tempfile.TemporaryDirectory() as d:
            out = rm.mix(voice, None, [1.0], 4.0, d)
        self.assertAlmostEqual(read(out)[2] / RATE, 4.0, delta=1 / 30.0)


class AudioSecondsTest(unittest.TestCase):
    def flac(self, seconds, rate=48000):
        with tempfile.TemporaryDirectory() as d:
            r = subprocess.run([FFMPEG, "-y", "-v", "error", "-f", "lavfi", "-i", "sine=frequency=220:sample_rate=%d:duration=%s"
                                % (rate, seconds), "-c:a", "flac", os.path.join(d, "m.flac")], capture_output=True)
            self.assertEqual(r.returncode, 0, r.stderr)
            with open(os.path.join(d, "m.flac"), "rb") as f:
                return f.read()

    def test_reads_the_streaminfo_of_a_real_flac(self):
        self.assertAlmostEqual(rm.flac_seconds(self.flac(2.5)), 2.5, places=3)
        self.assertAlmostEqual(rm.flac_seconds(self.flac(1.25, rate=44100)), 1.25, places=3)

    def test_skips_an_id3_tag_in_front(self):
        body = b"x" * 37
        size = bytes([0, 0, 0, len(body)])
        self.assertAlmostEqual(rm.flac_seconds(b"ID3\x04\x00\x00" + size + body + self.flac(3.0)), 3.0, places=3)

    def test_not_a_flac_is_none(self):
        for junk in (b"", b"flac", b"fLaC" + b"\x00" * 10, b"RIFF" + b"\x00" * 60):
            self.assertIsNone(rm.flac_seconds(junk))

    def test_audio_seconds_asks_ffmpeg_when_it_is_not_a_flac(self):
        self.assertAlmostEqual(rm.audio_seconds(self.flac(2.0)), 2.0, places=3)
        self.assertAlmostEqual(rm.audio_seconds(tone_wav(1.5)), 1.5, delta=0.05)
        self.assertIsNone(rm.audio_seconds(b"not audio at all"))


if __name__ == "__main__":
    unittest.main()
