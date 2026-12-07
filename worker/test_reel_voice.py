# Name reel voice: the ElevenLabs request, its error texts, retries, the line cache key and mp3 -> WAV.
import io
import json
import os
import subprocess
import tempfile
import unittest
from unittest import mock
import urllib.error

import imageio_ffmpeg

import reel_voice as rv
from render import JobError


class FakeResponse:
    def __init__(self, body):
        self.body = body

    def read(self):
        return self.body

    def __enter__(self):
        return self

    def __exit__(self, *a):
        return False


def http_error(code, body=None):
    raw = json.dumps(body).encode("utf-8") if body is not None else b""
    return urllib.error.HTTPError("http://x", code, "err", {}, io.BytesIO(raw))


class FakeOpener:
    def __init__(self, *results):
        self.results = list(results)
        self.requests = []

    def __call__(self, req, timeout=None):
        self.requests.append((req, timeout))
        r = self.results.pop(0)
        if isinstance(r, Exception):
            raise r
        return FakeResponse(r)


class SpeakTest(unittest.TestCase):
    def speak(self, *results):
        sleeps = []
        op = FakeOpener(*results)
        el = rv.ElevenLabs("KEY", opener=op, sleep=sleeps.append)
        return el, op, sleeps

    def test_request(self):
        el, op, _ = self.speak(b"mp3bytes")
        self.assertEqual(el.speak("VOICE", "Aria. A name with a quiet kind of power."), b"mp3bytes")
        req = op.requests[0][0]
        self.assertTrue(req.full_url.endswith("/v1/text-to-speech/VOICE?output_format=mp3_44100_128"))
        self.assertEqual(req.get_method(), "POST")
        self.assertEqual(req.get_header("Xi-api-key"), "KEY")
        body = json.loads(req.data.decode("utf-8"))
        self.assertEqual(body["model_id"], "eleven_v4")
        self.assertEqual(body["text"], "Aria. A name with a quiet kind of power.")
        self.assertEqual(body["voice_settings"], {"stability": 0.5, "similarity_boost": 0.75, "style": 0.0,
                                                  "use_speaker_boost": True})

    def test_error_texts(self):
        cases = [
            (401, {"detail": {"status": "quota_exceeded", "message": "x"}}, "ElevenLabs: out of credits. Top up, then press Try again."),
            (402, {"detail": {"status": "payment", "message": "x"}}, "ElevenLabs: out of credits. Top up, then press Try again."),
            (401, {"detail": {"status": "invalid_api_key", "message": "x"}}, "ElevenLabs: the API key in worker.env was refused. Check ELEVENLABS_API_KEY, then restart the worker "
             "(Task Scheduler: End, then Run) and press Try again."),
            (401, {"detail": {"status": "missing_permissions", "message": "x"}}, "ElevenLabs: the API key is missing the Text "
             "to Speech permission. On elevenlabs.io open Developers > API Keys, edit the key, set Text to Speech to Access, "
             "then press Try again."),
            (404, {"detail": {"status": "x", "message": "y"}}, "ElevenLabs: voice not found. Check the voice ID in Settings > Reels."),
            (400, {"detail": {"status": "voice_not_found", "message": "y"}}, "ElevenLabs: voice not found. Check the voice ID in Settings > Reels."),
            (422, {"detail": {"status": "bad", "message": "m" * 300}}, "ElevenLabs refused the line: " + "m" * 200),
            (400, {"detail": "plain words"}, "ElevenLabs refused the line: plain words"),
        ]
        for code, body, text in cases:
            el, _, sleeps = self.speak(http_error(code, body))
            with self.assertRaises(JobError) as cm:
                el.speak("V", "t")
            self.assertEqual(str(cm.exception), text, (code, body))
            self.assertEqual(sleeps, [])

    def test_retries_then_succeeds(self):
        el, op, sleeps = self.speak(http_error(429), http_error(503), b"ok")
        self.assertEqual(el.speak("V", "t"), b"ok")
        self.assertEqual(sleeps, [1, 2])

    def test_gives_up_after_four_retries(self):
        el, op, sleeps = self.speak(*[http_error(500)] * 5)
        with self.assertRaises(JobError) as cm:
            el.speak("V", "t")
        self.assertEqual(str(cm.exception), "ElevenLabs is not answering. Try again later.")
        self.assertEqual(sleeps, [1, 2, 4, 8])
        self.assertEqual(len(op.requests), 5)

    def test_key_never_in_errors(self):
        el = rv.ElevenLabs("sk-secret-123", opener=FakeOpener(http_error(401, {"detail": {"status": "x", "message": "sk-secret-123"}})))
        with self.assertRaises(JobError) as cm:
            el.speak("V", "t")
        self.assertNotIn("sk-secret-123", str(cm.exception))


class KeyAndWavTest(unittest.TestCase):
    def test_voice_key(self):
        k = rv.voice_key("v1", "Hello")
        self.assertEqual(k, rv.voice_key("v1", "Hello"))
        self.assertEqual(len(k), 16)
        self.assertNotEqual(k, rv.voice_key("v2", "Hello"))
        self.assertNotEqual(k, rv.voice_key("v1", "Hello."))
        with mock.patch.object(rv, "MODEL", "another_model"):
            self.assertNotEqual(k, rv.voice_key("v1", "Hello"))

    def test_mp3_to_wav48(self):
        with tempfile.TemporaryDirectory() as d:
            mp3 = os.path.join(d, "t.mp3")
            subprocess.run([imageio_ffmpeg.get_ffmpeg_exe(), "-y", "-v", "error", "-f", "lavfi", "-i",
                            "sine=frequency=330:duration=0.5:sample_rate=44100", "-ac", "1", mp3], check=True, timeout=60)
            with open(mp3, "rb") as f:
                wav = rv.mp3_to_wav48(f.read())
        import wave
        with wave.open(io.BytesIO(wav), "rb") as w:
            self.assertEqual((w.getframerate(), w.getnchannels(), w.getsampwidth()), (48000, 1, 2))
        self.assertAlmostEqual(rv.wav_seconds(wav), 0.5, delta=0.1)


if __name__ == "__main__":
    unittest.main()
