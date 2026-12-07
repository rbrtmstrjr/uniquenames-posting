# A name reel's pictures: 9:16 slides (a hook, one per name, a closing line) with a slow zoom, the name rising in as it
# is spoken, and a transition between slides; encoded with ffmpeg together with the mastered sound (reel_mix.mix).
#   timeline      when each slide starts / ends and when its voice line begins
#   text_layers   the text of a slide as separate transparent layers (handle, big rows, small line), drawn once
#   frame_at      one RGB frame at time t (the zoomed photo + text, or two slides mid-transition)
#   render_reel   timeline + layers + frames -> MP4 (H.264 yuv420p, AAC 192k, +faststart), returns the seconds
# Every frame is cut from a 2160x3840 copy of its photo with a float (sub-pixel) box, so slow zooms glide.
# Text stays out of the platform's overlay zones: nothing in the top 12%, bottom 25% or right 12%. The text sits near
# the top, between 13% and 37% of the height, with the small @handle just under it, so the child (asked for in the
# lower half of the photo, see TALL) stays clear of the text. Big and short, a small line under it (the owner's
# reference, 2026-12-07): a two-word name is two big rows over its meaning; the hook is "BIBLICAL" over "names for
# your baby boy"; the closing slide is "Want more baby names?" over "Please follow us.".
import collections
import concurrent.futures
import os
import queue
import subprocess
import tempfile
import threading
import time
from dataclasses import dataclass

from PIL import Image, ImageDraw, ImageFilter

import fonts
import reel_mix
from render import (JobError, LAYOUT, MEANING_TRACK, _largest, _text_w, _tracked_bbox, _track_px, _draw_text,
                    balanced_lines, fit_to_size)
from reel_voice import ffmpeg_exe

W, H, FPS = 1080, 1920, 30
SAFE = {"top": 0.12, "bottom": 0.25, "right": 0.12}
TEXT_BAND = (0.13, 0.37)
PAD_AFTER = 0.6
HOOK_LEAD = 0.3
TRANSITION = 0.4
MAX_SECONDS = 85.0
NAME_HOLD_MAX = 3.0                 # a name slide (its voice says just the name) shows this long, or its voice + PAD_AFTER
NAMES_BUDGET = 72.0                 # ... but all name slides together aim at this: 30 names show 2.4 s each (about 80 s)
TAIL = 2.0                          # the last slide holds this long for the music to ring out
TRANSITIONS = ("crossfade", "swipe_up", "zoom_through")
SRC_W, SRC_H = 2 * W, 2 * H
ZOOM = 0.06                         # 1.00 -> 1.06 (even slides) or 1.06 -> 1.00 (odd slides)
ZOOM_THROUGH = 0.15                 # the outgoing slide grows to 1.15 while it fades
RISE_PX, RISE_S = 40, 0.35          # the name rises 40 px and fades in over 0.35 s ...
MEANING_DELAY = 0.3                 # ... and the meaning fades in this much later
TEXT_X = (0.07, 0.87)               # text columns (left, right edge) as fractions of the width: clear of the right 12%
HANDLE_GAP = 0.03                   # the handle row starts this far (fraction of the height) under the text block
# Text sizes, as shares of the saved name / meaning sizes (Settings > Text); every row still fits the text column.
NAME_SIZE, NAME_PITCH = 1.5, 1.02   # a name slide: each word of the name on its own row, this far apart (x the size)
NAME_MEANING_SIZE = 1.2             # ... its meaning under it, letter-spaced like the cards but heavier than their
NAME_MEANING_WEIGHT = 600           # light 300, so it stays readable over a moving photo
HOOK_SIZE, CLOSING_SIZE = 1.6, 1.15  # the hook's / the closing slide's big line (up to 2 rows, MAIN_PITCH apart)
MAIN_PITCH = 1.08
HOOK_SHRINK = 0.6                   # the hook's big line stays on one row down to this share of its size
SECOND_SIZE, SECOND_WEIGHT = 1.35, 700  # their small line under it: the meaning font, bold
SHADOW = (0, 0, 0, 120)             # the cards' soft shadow
THREADS = max(1, min(6, (os.cpu_count() or 2) - 2))
LOOKAHEAD = 8
ENCODE_WAIT = 600                   # ffmpeg may take this long over one frame, and again to finish the file
PIPE_QUEUE = 4                      # frames waiting for ffmpeg's stdin (the writer thread feeds them)
_NO_WINDOW = getattr(subprocess, "CREATE_NO_WINDOW", 0)


@dataclass
class SlideMedia:
    kind: str            # "hook" | "name" | "closing"
    photo: "Image.Image"  # any size; fitted to 2160x3840 once
    title: str           # the big text: the name, or the hook's / closing slide's main line
    meaning: str         # the small line under it: the name's meaning, or the second line ("" = none)
    voice_seconds: float


@dataclass
class Segment:
    index: int
    start: float
    end: float
    voice_at: float
    transition_in: "str | None"


def smoothstep(p):
    p = min(1.0, max(0.0, float(p)))
    return p * p * (3 - 2 * p)


def name_hold(slides):
    """How long a name slide shows at least: NAME_HOLD_MAX, less when many names share NAMES_BUDGET."""
    n = sum(1 for s in slides if s.kind == "name")
    return min(NAME_HOLD_MAX, NAMES_BUDGET / n) if n else NAME_HOLD_MAX


def timeline(slides):
    """([Segment], total seconds). Slide k starts TRANSITION before slide k-1 ends; a slide lasts its lead (hook only)
    + voice + PAD_AFTER + TRANSITION, a name slide at least name_hold + TRANSITION (its meaning is read on screen);
    the last one holds TAIL longer (the total includes it)."""
    segs, start = [], 0.0
    hold = name_hold(slides)
    for i, s in enumerate(slides):
        lead = HOOK_LEAD if s.kind == "hook" else 0.0
        body = float(s.voice_seconds) + PAD_AFTER
        if s.kind == "name":
            body = max(body, hold)
        end = start + lead + body + TRANSITION
        if i == len(slides) - 1:
            end += TAIL
        segs.append(Segment(i, start, end, start + lead, TRANSITIONS[(i - 1) % len(TRANSITIONS)] if i else None))
        start = end - TRANSITION
    total = segs[-1].end if segs else 0.0
    if total > MAX_SECONDS:
        raise JobError("This reel would be %.1f seconds long, and a reel can be at most %d seconds. Swap a long name for "
                       "a shorter one." % (total, int(MAX_SECONDS)))
    return segs, total


def zoom_at(index, p):
    """Zoom of slide `index` at progress p (0-1): in on even slides, out on odd ones, eased."""
    e = smoothstep(p)
    return 1.0 + ZOOM * (e if index % 2 == 0 else 1.0 - e)


def reveal_alpha(t, at, seconds=RISE_S):
    """0 before `at`, eased up to 1 over `seconds`."""
    return smoothstep((t - at) / seconds)


def prepare_source(photo):
    """The photo fitted once to the 2160x3840 source every frame is cut from."""
    return fit_to_size(photo.convert("RGB"), SRC_W, SRC_H)


class LazySources:
    """The slides' 2160x3840 sources, each made when a frame first needs it; only the last KEEP are held (a 30-name
    reel would otherwise hold 32 of them, about 800 MB). Safe across the frame threads."""
    KEEP = 4

    def __init__(self, slides):
        self.slides = slides
        self.made = collections.OrderedDict()
        self.lock = threading.Lock()

    def __getitem__(self, i):
        with self.lock:
            if i not in self.made:
                self.made[i] = prepare_source(self.slides[i].photo)
                while len(self.made) > self.KEEP:
                    self.made.popitem(last=False)
            self.made.move_to_end(i)
            return self.made[i]


# ---------------------------------------------------------------- text
class Placed:
    """A text layer cut to its ink: RGB + alpha (L) + where it sits on the 1080x1920 canvas."""

    def __init__(self, rgba, xy=(0, 0)):
        box = rgba.getchannel("A").point(lambda v: 255 if v > 0 else 0).getbbox()
        if box is None:
            box = (0, 0, 1, 1)
        rgba = rgba.crop(box)
        self.rgb, self.alpha = rgba.convert("RGB"), rgba.getchannel("A")
        self.xy = (xy[0] + box[0], xy[1] + box[1])

    def full(self):
        out = Image.new("RGBA", (W, H), (0, 0, 0, 0))
        out.paste(Image.merge("RGBA", self.rgb.split() + (self.alpha,)), self.xy)
        return out


def _draw(parts):
    """White text with the cards' soft shadow on a transparent 1080x1920 layer. parts: [{text, font, xy, track, alpha}]."""
    halo = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    hd = ImageDraw.Draw(halo)
    off = max(2, W // 400)
    for p in parts:
        _draw_text(hd, (p["xy"][0], p["xy"][1] + off), p["text"], p["font"], SHADOW, p.get("track", 0.0))
    out = Image.alpha_composite(Image.new("RGBA", (W, H), (0, 0, 0, 0)), halo.filter(ImageFilter.GaussianBlur(max(3, W // 220))))
    d = ImageDraw.Draw(out)
    for p in parts:
        _draw_text(d, p["xy"], p["text"], p["font"], (255, 255, 255, p.get("alpha", 255)), p.get("track", 0.0))
    return out


def _fit_rows(font_id, rows, px, max_w):
    """The title font at the largest size up to px where every row fits max_w (all rows one size)."""
    load = lambda s: fonts.load_safe(font_id, LAYOUT["titleWeight"], s)  # noqa: E731
    size = _largest(lambda s: max(_text_w(load(s), r) for r in rows) <= max_w, LAYOUT["minPx"], int(px))
    return load(size or LAYOUT["minPx"])


def _fit_wrapped(font_id, weight, text, px, max_w, max_lines=2, shrink_first=LAYOUT["meaningShrinkFirst"], track=0.0):
    """(font, lines) for a line that may wrap (like the front card's title): one line, shrinking to shrink_first of
    px; then 2 to max_lines balanced lines in that size range; then smaller on the most lines. `track`: letter
    spacing in em, counted in every width."""
    load = lambda s: fonts.load_safe(font_id, weight, s)  # noqa: E731
    words = text.split() or [""]
    floor = max(LAYOUT["minPx"], int(px * shrink_first))
    most = max(1, min(max_lines, len(words)))

    def fits(n):
        return lambda s: max(_text_w(load(s), ln, track) for ln in balanced_lines(load(s), words, n, track)) <= max_w

    for n in range(1, most + 1):
        size = _largest(fits(n), floor, int(px))
        if size:
            return load(size), balanced_lines(load(size), words, n, track)
    size = _largest(fits(most), LAYOUT["minPx"], floor - 1) or LAYOUT["minPx"]
    return load(size), balanced_lines(load(size), words, most, track)


def _centered(lines, font, y, cx, track=0.0, line_pitch=None, gap_first=None):
    """Parts for stacked lines, each centred on x = cx; first line's ink top at y."""
    parts = []
    first = font.getbbox(lines[0])
    pitch = line_pitch or font.size * (1 + LAYOUT["lineGap"])
    for i, ln in enumerate(lines):
        bb = _tracked_bbox(font, ln, track)
        parts.append({"text": ln, "font": font, "xy": (cx - (bb[0] + bb[2]) / 2, y - first[1] + i * pitch), "track": _track_px(font, track),
                      "box": None, "bb": bb})
    return parts


def _bottom(parts):
    return max(p["xy"][1] + p["bb"][3] for p in parts)


def _top(parts):
    return min(p["xy"][1] + p["bb"][1] for p in parts)


def text_layers(slide, style, handle):
    """(base, title, meaning) Placed layers (meaning may be None): base = the handle (always shown), title = the big
    rows, meaning = the small line under them (a name's meaning, or the hook's / closing slide's second line).
    The name and the hook's big line are in capitals when the title font is shown in capitals; the closing slide's
    big line keeps its case ("Want more baby names?"). A block taller than the band shrinks as a whole."""
    cx = (TEXT_X[0] + TEXT_X[1]) / 2 * W
    max_w = (TEXT_X[1] - TEXT_X[0]) * W
    band_top, band_bottom = TEXT_BAND[0] * H, TEXT_BAND[1] * H
    room = (band_bottom - band_top) * 0.96
    main = " ".join(slide.title.split())
    second = " ".join((slide.meaning or "").split())
    if fonts.caps(style.title_font) and slide.kind != "closing":
        main = main.upper()
    scale = 1.0
    while True:
        if slide.kind == "name":
            rows = main.split() or [main]   # "MATTHEW CALEB" -> MATTHEW / CALEB, one size
            tf = _fit_rows(style.title_font, rows, style.title_size * NAME_SIZE * scale, max_w)
            tparts = _centered(rows, tf, 0, cx, line_pitch=tf.size * NAME_PITCH)
            px, track = style.meaning_size * NAME_MEANING_SIZE * scale, MEANING_TRACK
            mf, lines = (_fit_wrapped(style.meaning_font, NAME_MEANING_WEIGHT, second, px, max_w, LAYOUT["meaningMaxLines"],
                                      track=track) if second else (None, []))
        else:
            hook = slide.kind == "hook"
            # an older reel's hook / closing slide has one long line and no second one: it may take 3 rows
            tf, rows = _fit_wrapped(style.title_font, LAYOUT["titleWeight"], main,
                                    style.title_size * (HOOK_SIZE if hook else CLOSING_SIZE) * scale, max_w,
                                    2 if second else 3, HOOK_SHRINK if hook else LAYOUT["meaningShrinkFirst"])
            tparts = _centered(rows, tf, 0, cx, line_pitch=tf.size * MAIN_PITCH)
            px, track = style.meaning_size * SECOND_SIZE * scale, 0.0
            mf, lines = _fit_wrapped(style.meaning_font, SECOND_WEIGHT, second, px, max_w) if second else (None, [])
        mparts = _centered(lines, mf, _bottom(tparts) + W * LAYOUT["gap"] * scale, cx, track) if lines else []
        both = tparts + mparts
        height = _bottom(both) - _top(both)
        if height <= room or scale < 0.3:
            break
        scale *= 0.9
    dy = (band_top + band_bottom) / 2 - (_top(both) + _bottom(both)) / 2
    for p in both:
        p["xy"] = (p["xy"][0], p["xy"][1] + dy)
    mk = fonts.load_safe(style.mark_font, LAYOUT["bodyWeight"], max(1, int(style.mark_size * W / LAYOUT["baseWidth"])))
    hb = mk.getbbox(handle)
    handle_top = _bottom(both) + HANDLE_GAP * H
    base = _draw([{"text": handle, "font": mk, "xy": (cx - (hb[0] + hb[2]) / 2, handle_top - hb[1]), "alpha": 200}])
    return (Placed(base), Placed(_draw(tparts)), Placed(_draw(mparts)) if mparts else None)


def text_layer(slide, style, handle):
    """The whole text of a slide (title, meaning, handle) as one RGBA 1080x1920 image."""
    out = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    for layer in text_layers(slide, style, handle):
        if layer is not None:
            out = Image.alpha_composite(out, layer.full())
    return out


# ---------------------------------------------------------------- frames
def _paste(img, layer, amount=1.0, dy=0):
    if layer is None or amount <= 0:
        return
    a = layer.alpha if amount >= 1.0 else layer.alpha.point(lambda v: int(v * amount + 0.5))
    img.paste(layer.rgb, (layer.xy[0], layer.xy[1] + int(dy)), a)


def _cut(src, zoom):
    sw, sh = src.size
    bw, bh = sw / zoom, sh / zoom
    x0, y0 = (sw - bw) / 2, (sh - bh) / 2
    return src.resize((W, H), Image.BICUBIC, box=(x0, y0, x0 + bw, y0 + bh))


def _slide_frame(i, t, segs, slides, layers, sources):
    seg = segs[i]
    p = (t - seg.start) / max(1e-6, seg.end - seg.start)
    img = _cut(sources[i], zoom_at(i, p))
    ly = layers[i]
    if isinstance(ly, Image.Image):   # one finished text image: shown as it is
        img.paste(ly.convert("RGB"), (0, 0), ly.getchannel("A"))
        return img
    base, title, meaning = ly
    _paste(img, base)
    if slides[i].kind == "hook":   # the first thing seen: all of it from the first frame
        _paste(img, title)
        _paste(img, meaning)
    else:
        e = reveal_alpha(t, seg.voice_at)
        _paste(img, title, e, RISE_PX * (1 - e))
        _paste(img, meaning, reveal_alpha(t, seg.voice_at + MEANING_DELAY, 0.3))
    return img


def frame_at(t, segs, slides, layers, sources):
    """The RGB 1080x1920 frame at time t (clamped to the reel). layers[i]: text_layers(...) or one RGBA image."""
    active = [s.index for s in segs if s.start <= t < s.end]
    if not active:
        active = [0 if t < segs[0].start else len(segs) - 1]
        t = min(max(t, segs[0].start), segs[-1].end)
    if len(active) == 1:
        return _slide_frame(active[0], t, segs, slides, layers, sources)
    i, j = active[0], active[-1]
    a, b = _slide_frame(i, t, segs, slides, layers, sources), _slide_frame(j, t, segs, slides, layers, sources)
    e = smoothstep((t - segs[j].start) / TRANSITION)
    kind = segs[j].transition_in
    if kind == "swipe_up":
        out = Image.new("RGB", (W, H))
        off = int(round(e * H))
        out.paste(a, (0, -off))
        out.paste(b, (0, H - off))
        return out
    if kind == "zoom_through":
        a = _cut(a, 1.0 + ZOOM_THROUGH * e)
    return Image.blend(a, b, e)


# ---------------------------------------------------------------- encode
def _tail(f):
    f.seek(0)
    return f.read().decode("utf-8", "replace")[-300:]


def encode(frames, audio_wav_path, out_mp4, fps=FPS):
    """Pipes raw RGB frames (PIL images, 1080x1920) into ffmpeg with the audio; writes out_mp4 + ".part", then renames.
    A helper thread writes the frames to ffmpeg's stdin through a small queue, so a stalled ffmpeg can't hang the worker
    (and with it the cards): a write that takes over ENCODE_WAIT seconds kills ffmpeg. A write that failed is an error
    even if ffmpeg then exits 0 (the video would be cut short). The .part is removed on every failure."""
    part = out_mp4 + ".part"
    cmd = [ffmpeg_exe(), "-y", "-nostdin", "-hide_banner", "-v", "error",
           "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", "%dx%d" % (W, H), "-r", str(fps), "-i", "-", "-i", audio_wav_path,
           "-map", "0:v", "-map", "1:a",
           "-vf", "scale=out_color_matrix=bt709:out_range=tv,format=yuv420p",
           "-c:v", "libx264", "-preset", "fast", "-crf", "18", "-profile:v", "high",
           "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709",
           "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart", "-f", "mp4", part]
    with tempfile.TemporaryFile() as err:
        proc = subprocess.Popen(cmd, stdin=subprocess.PIPE, stdout=subprocess.DEVNULL, stderr=err, creationflags=_NO_WINDOW)
        q = queue.Queue(maxsize=PIPE_QUEUE)
        broken = threading.Event()
        writing = [None]                 # when the write in progress started (None = not writing)

        def writer():
            while True:
                buf = q.get()
                if buf is None:
                    break
                writing[0] = time.monotonic()
                try:
                    proc.stdin.write(buf)
                except (OSError, ValueError):  # BrokenPipeError, EINVAL on Windows, or killed: ffmpeg quit early
                    broken.set()
                    break
                finally:
                    writing[0] = None
            try:
                proc.stdin.close()
            except (OSError, ValueError):
                pass

        th = threading.Thread(target=writer, name="ffmpeg-stdin", daemon=True)
        th.start()

        def stalled():
            started = writing[0]
            return started is not None and time.monotonic() - started > ENCODE_WAIT

        def put(item):
            """True once queued; False when the writer stopped (ffmpeg quit). JobError when ffmpeg stopped taking frames."""
            while True:
                if broken.is_set() or not th.is_alive():
                    return False
                if stalled():
                    raise JobError("ffmpeg couldn't make the video: it stopped taking frames for over %d seconds." % ENCODE_WAIT)
                try:
                    q.put(item, timeout=0.5)
                    return True
                except queue.Full:
                    pass

        try:
            try:
                for img in frames:
                    if img.size != (W, H):
                        raise JobError("A reel frame has the wrong size.")
                    if not put(img.convert("RGB").tobytes()):
                        break
                else:
                    put(None)
            finally:
                close = getattr(frames, "close", None)
                if close:
                    close()  # stops any queued frame renders now
            while th.is_alive():
                if stalled():
                    raise JobError("ffmpeg couldn't make the video: it stopped taking frames for over %d seconds." % ENCODE_WAIT)
                th.join(timeout=0.5)
            try:
                code = proc.wait(timeout=ENCODE_WAIT)
            except subprocess.TimeoutExpired:
                raise JobError("ffmpeg took too long finishing the video.")
            if code != 0:
                raise JobError("ffmpeg couldn't make the video: %s" % (_tail(err) or "it stopped with code %s." % code))
            if broken.is_set():
                raise JobError("ffmpeg couldn't make the video: it stopped reading the frames early, so the video would be "
                               "cut short.")
            os.replace(part, out_mp4)
        except BaseException:
            if proc.poll() is None:
                proc.kill()             # a write blocked on the dead pipe fails now, and the writer thread ends
            try:
                q.put_nowait(None)      # a writer waiting for the next frame ends too
            except queue.Full:
                pass
            try:
                proc.wait(timeout=30)
            except subprocess.TimeoutExpired:
                pass
            th.join(timeout=5)
            if not th.is_alive():   # (a writer still stuck in a write owns stdin; it closes it when the write fails)
                try:
                    proc.stdin.close()
                except (OSError, ValueError):
                    pass
            if os.path.exists(part):
                try:
                    os.remove(part)
                except OSError:
                    pass
            raise


def _frames(total, segs, slides, layers, sources, log):
    n = max(1, int(round(total * FPS)))
    step = max(1, n // 10)
    ex = concurrent.futures.ThreadPoolExecutor(THREADS)
    try:
        pending = []
        nxt = 0
        for k in range(n):
            while nxt < n and len(pending) < LOOKAHEAD:
                pending.append(ex.submit(frame_at, nxt / float(FPS), segs, slides, layers, sources))
                nxt += 1
            yield pending.pop(0).result()
            if (k + 1) % step == 0:
                log("reel frames: %d%%" % round(100.0 * (k + 1) / n))
    finally:
        ex.shutdown(wait=True, cancel_futures=True)


SQUARE = "Composition: square frame"
# The same words as VERTICAL in lib/name-reels/plan.ts: the child low in the frame, the text area on top kept clear.
TALL = ("Composition: tall vertical 9:16 frame, the subject in the lower half of the frame, "
        "the top third of the frame is empty backdrop")


def tall_prompt(prompt):
    """A card's photo prompt asked for a tall 9:16 frame instead of a square one."""
    return prompt.replace(SQUARE, TALL)


def make_reel(slides, wavs, music_flac, style, handle, out_mp4, log=print):
    """The whole assembly the look test and the worker share: timeline, the voice track, the mix (music_flac may be
    None = no music), then render_reel into out_mp4. wavs: the 48 kHz voice WAV of each slide. Returns seconds."""
    segs, total = timeline(slides)
    with tempfile.TemporaryDirectory() as work:
        voice = reel_mix.voice_track([(s.voice_at, w) for s, w in zip(segs, wavs)], total)
        audio = reel_mix.mix(voice, music_flac, [s.start for s in segs[1:]], total, work)
        return render_reel(slides, style, handle, audio, out_mp4, log)


def render_reel(slides, style, handle, audio_wav, out_mp4, log=print):
    """Renders the reel to out_mp4. Returns its length in seconds. JobError if it would pass MAX_SECONDS."""
    segs, total = timeline(slides)
    layers = [text_layers(s, style, handle) for s in slides]
    sources = LazySources(slides)
    with tempfile.TemporaryDirectory() as d:
        wav = os.path.join(d, "reel.wav")
        with open(wav, "wb") as f:
            f.write(audio_wav)
        encode(_frames(total, segs, slides, layers, sources, log), wav, out_mp4)
    return total
