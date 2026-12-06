# A name reel's sound, built with ffmpeg and numpy (no licensed audio):
#   voice_track  the spoken lines (48 kHz mono WAVs) placed at their start times on one silent track
#   whoosh_wav   a soft whoosh (filtered noise swelling in and out), one per transition
#   mix          voice + music bed (18%, ducked about 9 dB under the voice by a sidechain, faded out over the last
#                2 s) + whooshes (each peaking about 12 dB under the voice), then mastered with a two-pass
#                loudnorm to -14 LUFS, true peak -1.5 dB. Output: 48 kHz stereo 16-bit WAV, exactly `total` s.
#   audio_seconds  how long a music bed is (the FLAC's STREAMINFO block, else ffmpeg's answer)
import io
import json
import math
import os
import re
import subprocess
import tempfile
import wave

import numpy as np

from render import JobError

RATE = 48000
FMT = "aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo"
MUSIC_VOLUME = 0.18
DUCK = "threshold=0.02:ratio=6:attack=50:release=400"
MUSIC_FADE_OUT = 2.0
WHOOSH_UNDER_DB = 12.0
MASTER = "I=-14:TP=-1.5:LRA=11"
FFMPEG_TIMEOUT = 180
_NO_WINDOW = getattr(subprocess, "CREATE_NO_WINDOW", 0)


def _ffmpeg(args, cwd=None, what="the sound"):
    import imageio_ffmpeg
    try:
        r = subprocess.run([imageio_ffmpeg.get_ffmpeg_exe(), "-y", "-nostdin", "-hide_banner", "-nostats"] + args, cwd=cwd,
                           capture_output=True, timeout=FFMPEG_TIMEOUT, creationflags=_NO_WINDOW)
    except subprocess.TimeoutExpired:
        raise JobError("ffmpeg took over %d seconds making %s." % (FFMPEG_TIMEOUT, what))
    if r.returncode != 0:
        raise JobError("ffmpeg couldn't make %s: %s" % (what, r.stderr.decode("utf-8", "replace")[-200:]))
    return r.stderr.decode("utf-8", "replace")


def flac_seconds(data):
    """Length in seconds of FLAC bytes from the STREAMINFO block (total samples / sample rate), or None when the bytes
    are not a FLAC or it does not say (an ID3 tag in front is skipped)."""
    data = bytes(data or b"")
    i = 0
    if data[:3] == b"ID3" and len(data) >= 10:  # ID3v2: 10-byte header, a synchsafe size, maybe a 10-byte footer
        size = (data[6] & 0x7F) << 21 | (data[7] & 0x7F) << 14 | (data[8] & 0x7F) << 7 | (data[9] & 0x7F)
        i = 10 + size + (10 if data[5] & 0x10 else 0)
    if data[i:i + 4] != b"fLaC" or len(data) < i + 8 + 34:
        return None
    block = data[i + 4:i + 8]
    if block[0] & 0x7F != 0 or int.from_bytes(block[1:4], "big") < 34:  # STREAMINFO is always the first block
        return None
    info = int.from_bytes(data[i + 8 + 10:i + 8 + 18], "big")  # rate (20 bits), channels (3), bits (5), samples (36)
    rate, samples = info >> 44, info & ((1 << 36) - 1)
    if not rate or not samples:
        return None
    return samples / float(rate)


def audio_seconds(data):
    """How long a music bed is, in seconds: from its FLAC header, else as ffmpeg reads it; None if neither can tell."""
    seconds = flac_seconds(data)
    if seconds is not None:
        return seconds
    with tempfile.TemporaryDirectory() as tmp:
        with open(os.path.join(tmp, "music"), "wb") as f:
            f.write(data or b"")
        try:
            text = _ffmpeg(["-i", "music", "-f", "null", "-"], cwd=tmp, what="the music length")
        except JobError:
            return None
    m = re.search(r"Duration: (\d+):(\d+):(\d+(?:\.\d+)?)", text)
    return int(m.group(1)) * 3600 + int(m.group(2)) * 60 + float(m.group(3)) if m else None


def _wav_bytes(samples, channels=1):
    buf = io.BytesIO()
    with wave.open(buf, "wb") as w:
        w.setnchannels(channels)
        w.setsampwidth(2)
        w.setframerate(RATE)
        w.writeframes(samples.astype("<i2").tobytes())
    return buf.getvalue()


def _samples(wav):
    with wave.open(io.BytesIO(wav), "rb") as w:
        if w.getsampwidth() != 2 or w.getframerate() != RATE:
            raise JobError("Unexpected audio format.")
        data = np.frombuffer(w.readframes(w.getnframes()), dtype="<i2")
        return data.reshape(-1, w.getnchannels())[:, 0] if w.getnchannels() > 1 else data


def voice_track(lines, total):
    """One mono 48 kHz WAV `total` s long with each (start_s, wav48) line placed at its start (cut at the end)."""
    n = int(round(float(total) * RATE))
    track = np.zeros(n, dtype=np.int32)
    for start, wav in lines:
        s = _samples(wav).astype(np.int32)
        at = int(round(float(start) * RATE))
        if at >= n:
            continue
        piece = s[:n - at]
        track[at:at + len(piece)] += piece
    return _wav_bytes(np.clip(track, -32768, 32767))


def whoosh_wav(seconds=0.5):
    """A soft whoosh as 48 kHz mono WAV bytes: pink-ish noise, band filtered, swelling in and fading out."""
    import tempfile
    d = float(seconds)
    graph = ("anoisesrc=color=pink:sample_rate=48000:amplitude=0.9:duration=%.3f:seed=11,highpass=f=350,lowpass=f=5000,"
             "afade=t=in:st=0:d=%.3f:curve=exp,afade=t=out:st=%.3f:d=%.3f:curve=tri[out]"
             % (d, d * 0.64, d * 0.64, d * 0.36))
    with tempfile.TemporaryDirectory() as tmp:
        _ffmpeg(["-v", "error", "-filter_complex", graph, "-map", "[out]", "-ac", "1", "-ar", str(RATE), "-c:a", "pcm_s16le",
                 "whoosh.wav"], cwd=tmp, what="a whoosh")
        with open(os.path.join(tmp, "whoosh.wav"), "rb") as f:
            return f.read()


def _peak_db(wav):
    peak = int(np.abs(_samples(wav).astype(np.int32)).max(initial=0))
    return 20 * math.log10(peak / 32768.0) if peak else float("-inf")


def _measure(path, cwd):
    text = _ffmpeg(["-i", path, "-af", "loudnorm=%s:print_format=json" % MASTER, "-f", "null", "-"], cwd=cwd,
                   what="the loudness measurement")
    blocks = re.findall(r"\{[^{}]*\"input_i\"[^{}]*\}", text)
    if not blocks:
        raise JobError("Couldn't measure the reel's loudness.")
    return json.loads(blocks[-1])


def mix(voice, music_flac, whooshes_at, total, workdir):
    """Mastered 48 kHz stereo WAV bytes, `total` s long. voice: mono 48 kHz WAV (voice_track). music_flac None
    (tests only) = voice and whooshes only. whooshes_at: seconds. workdir: a folder for the temporary files."""
    total = float(total)
    os.makedirs(workdir, exist_ok=True)
    p = lambda name: os.path.join(workdir, name)  # noqa: E731
    with open(p("voice.wav"), "wb") as f:
        f.write(voice)
    inputs = ["-i", "voice.wav"]
    parts = ["[0:a]%s,apad,atrim=0:%.3f,asetpts=PTS-STARTPTS,asplit=2[voice][key]" % (FMT, total)]
    mixed = ["[voice]"]
    nxt = 1
    if music_flac is not None:
        with open(p("music.flac"), "wb") as f:
            f.write(music_flac)
        inputs += ["-i", "music.flac"]
        parts.append("[1:a]%s,apad,atrim=0:%.3f,asetpts=PTS-STARTPTS,volume=%g,"
                     "afade=t=out:st=%.3f:d=%g[bed]" % (FMT, total, MUSIC_VOLUME, max(0.0, total - MUSIC_FADE_OUT), MUSIC_FADE_OUT))
        parts.append("[bed][key]sidechaincompress=%s:makeup=1[ducked]" % DUCK)
        mixed.append("[ducked]")
        nxt = 2
    else:
        parts[0] = parts[0].replace("asplit=2[voice][key]", "anull[voice]")
    if whooshes_at:
        w = whoosh_wav()
        gain = _peak_db(voice) - WHOOSH_UNDER_DB - _peak_db(w) if math.isfinite(_peak_db(voice)) else -18.0
        with open(p("whoosh.wav"), "wb") as f:
            f.write(w)
        for k, at in enumerate(whooshes_at):
            inputs += ["-i", "whoosh.wav"]
            parts.append("[%d:a]%s,volume=%.2fdB,adelay=%d:all=1,apad,atrim=0:%.3f,asetpts=PTS-STARTPTS[w%d]"
                         % (nxt + k, FMT, gain, int(round(max(0.0, float(at)) * 1000)), total, k))
            mixed.append("[w%d]" % k)
    parts.append("%samix=inputs=%d:duration=first:normalize=0,atrim=0:%.3f[mix]" % ("".join(mixed), len(mixed), total))
    _ffmpeg(["-v", "error"] + inputs + ["-filter_complex", ";\n".join(parts), "-map", "[mix]", "-ar", str(RATE), "-ac", "2",
                                        "-c:a", "pcm_f32le", "premix.wav"], cwd=workdir, what="the mix")
    m = _measure("premix.wav", workdir)
    try:
        measured = {k: float(m[k]) for k in ("input_i", "input_tp", "input_lra", "input_thresh", "target_offset")}
    except (KeyError, ValueError):
        raise JobError("Couldn't measure the reel's loudness.")
    if not all(math.isfinite(v) for v in measured.values()):
        raise JobError("The reel's sound came out silent.")
    second = ("loudnorm=%s:measured_I=%.2f:measured_TP=%.2f:measured_LRA=%.2f:measured_thresh=%.2f:offset=%.2f:linear=true,"
              "aresample=%d" % (MASTER, measured["input_i"], measured["input_tp"], measured["input_lra"],
                                measured["input_thresh"], measured["target_offset"], RATE))
    _ffmpeg(["-v", "error", "-i", "premix.wav", "-af", second, "-ar", str(RATE), "-ac", "2", "-c:a", "pcm_s16le",
             "-t", "%.3f" % total, "master.wav"], cwd=workdir, what="the master")
    with open(p("master.wav"), "rb") as f:
        return f.read()
