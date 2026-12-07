# A name reel's narration: one ElevenLabs text-to-speech call per line (mp3), the cache key for a line, and the
# conversion to the 48 kHz mono WAV the mix works with. Model: Eleven v4 (`eleven_v4`, the owner's choice 2026-12-07).
# The API key only comes from worker.env (the caller
# passes it in); it is never logged or put in an error text.
import hashlib
import io
import json
import os
import subprocess
import tempfile
import time
import urllib.error
import urllib.request
import wave

from render import JobError

MODEL = "eleven_v4"
OUTPUT_FORMAT = "mp3_44100_128"
API = "https://api.elevenlabs.io/v1/text-to-speech/"
VOICE_SETTINGS = {"stability": 0.5, "similarity_boost": 0.75, "style": 0.0, "use_speaker_boost": True}
RETRY_WAITS = (1, 2, 4, 8)
FFMPEG_TIMEOUT = 60
_NO_WINDOW = getattr(subprocess, "CREATE_NO_WINDOW", 0)

OUT_OF_CREDITS = "ElevenLabs: out of credits. Top up, then press Try again."
KEY_REFUSED = ("ElevenLabs: the API key in worker.env was refused. Check ELEVENLABS_API_KEY, then restart the worker "
               "(Task Scheduler: End, then Run) and press Try again.")
MISSING_PERMISSION = ("ElevenLabs: the API key is missing the Text to Speech permission. On elevenlabs.io open Developers > "
                      "API Keys, edit the key, set Text to Speech to Access, then press Try again.")
VOICE_NOT_FOUND = "ElevenLabs: voice not found. Check the voice ID in Settings > Reels."
NOT_ANSWERING = "ElevenLabs is not answering. Try again later."


def _detail(e):
    """(status, message) from an ElevenLabs error body: {"detail": {"status", "message"}} (or a plain string)."""
    try:
        d = json.loads(e.read().decode("utf-8", "replace")).get("detail")
    except Exception:
        return "", ""
    if isinstance(d, dict):
        return str(d.get("status") or ""), str(d.get("message") or "")
    return "", str(d or "")


class ElevenLabs:
    def __init__(self, api_key, opener=urllib.request.urlopen, timeout=60, sleep=time.sleep):
        self.api_key = api_key
        self.opener = opener
        self.timeout = timeout
        self.sleep = sleep

    def _request(self, voice_id, text):
        body = {"text": text, "model_id": MODEL, "voice_settings": VOICE_SETTINGS}
        return urllib.request.Request(
            "%s%s?output_format=%s" % (API, voice_id, OUTPUT_FORMAT), data=json.dumps(body).encode("utf-8"),
            headers={"xi-api-key": self.api_key, "Content-Type": "application/json", "Accept": "audio/mpeg"},
            method="POST")

    def speak(self, voice_id, text):
        """mp3 bytes of `text` spoken in `voice_id`. 429/5xx and network errors retry (1, 2, 4, 8 s)."""
        for attempt in range(len(RETRY_WAITS) + 1):
            try:
                with self.opener(self._request(voice_id, text), timeout=self.timeout) as r:
                    return r.read()
            except urllib.error.HTTPError as e:
                if e.code != 429 and e.code < 500:
                    status, message = _detail(e)
                    if (e.code == 401 and status == "quota_exceeded") or e.code == 402:
                        raise JobError(OUT_OF_CREDITS)
                    if e.code == 401 and status == "missing_permissions":
                        raise JobError(MISSING_PERMISSION)
                    if e.code == 401:
                        raise JobError(KEY_REFUSED)
                    if e.code == 404 or status == "voice_not_found":
                        raise JobError(VOICE_NOT_FOUND)
                    raise JobError("ElevenLabs refused the line: %s" % message[:200])
            except (urllib.error.URLError, OSError):
                pass
            if attempt < len(RETRY_WAITS):
                self.sleep(RETRY_WAITS[attempt])
        raise JobError(NOT_ANSWERING)


def voice_key(voice_id, text):
    """A line's cache key: the model, the voice and the words (a new model makes new lines)."""
    return hashlib.sha1((MODEL + "\n" + voice_id + "\n" + text).encode("utf-8")).hexdigest()[:16]


def ffmpeg_exe():
    import imageio_ffmpeg
    return imageio_ffmpeg.get_ffmpeg_exe()


def mp3_to_wav48(mp3):
    """48 kHz mono 16-bit WAV bytes from mp3 bytes."""
    with tempfile.TemporaryDirectory() as d:
        src, out = os.path.join(d, "in.mp3"), os.path.join(d, "out.wav")
        with open(src, "wb") as f:
            f.write(mp3)
        try:
            r = subprocess.run([ffmpeg_exe(), "-y", "-nostdin", "-hide_banner", "-v", "error", "-i", src, "-ar", "48000",
                                "-ac", "1", "-c:a", "pcm_s16le", out], capture_output=True, timeout=FFMPEG_TIMEOUT,
                               creationflags=_NO_WINDOW)
        except subprocess.TimeoutExpired:
            raise JobError("ffmpeg took too long converting the voice.")
        if r.returncode != 0:
            raise JobError("ffmpeg couldn't read the voice: %s" % r.stderr.decode("utf-8", "replace")[-200:])
        with open(out, "rb") as f:
            return f.read()


def wav_seconds(wav):
    with wave.open(io.BytesIO(wav), "rb") as w:
        return w.getnframes() / float(w.getframerate())
