# A name reel's background music: ACE-Step 1.5 through ComfyUI's native nodes makes one unique instrumental bed
# per reel as a FLAC (the caller asks for the reel's length plus a few seconds, because ACE-Step writes a song that
# ends). missing_models() asks ComfyUI whether the three model files are installed, so the step can say so in
# plain words before it queues anything. reel_mix.py puts the bed under the voice.
import json
import time
import urllib.error
import urllib.parse
import urllib.request

from render import DEFAULT_NAMESPACE, JobError, comfy_client_id, http_json

TAGS = "heartwarming, soft piano, gentle strings, warm lullaby, slow, instrumental, no vocals"
COMFY_CLOSED = "ComfyUI is closed. Open ComfyUI Desktop on your PC, then press Retry."
UNEXPECTED = ("ComfyUI answered in a way the worker doesn't understand while checking the music model: %s. "
              "Update the worker or ComfyUI.")
POLL_SECONDS = 1.5
BEAT_SECONDS = 20.0
MODEL_FILES = {"UNETLoader": "acestep_v1.5_turbo.safetensors",
               "DualCLIPLoader": ("qwen_0.6b_ace15.safetensors", "qwen_1.7b_ace15.safetensors"),
               "VAELoader": "ace_1.5_vae.safetensors"}
# the input each loader lists its files under in /object_info/<Loader>
_LOADER_INPUTS = {"UNETLoader": ("unet_name",), "DualCLIPLoader": ("clip_name1", "clip_name2"), "VAELoader": ("vae_name",)}


def _options(v):
    """The file names of one combo input, in either shape ComfyUI reports: [[names...], {...}] (classic) or
    ["COMBO", {"options": [names...]}] (newer builds). None when it is neither."""
    if isinstance(v, (list, tuple)) and v:
        if v[0] == "COMBO":
            opts = v[1].get("options") if len(v) > 1 and isinstance(v[1], dict) else None
            return list(opts) if isinstance(opts, (list, tuple)) else None
        if isinstance(v[0], (list, tuple)):
            return list(v[0])
    return None


def missing_models(comfy_url, get=http_json):
    """Names of the ACE-Step model files ComfyUI does not list ([] = all there)."""
    comfy = comfy_url.rstrip("/")
    missing = []
    for loader, fields in _LOADER_INPUTS.items():
        wanted = MODEL_FILES[loader]
        wanted = (wanted,) if isinstance(wanted, str) else wanted
        try:
            info = get(comfy + "/object_info/" + loader, timeout=15)
        except urllib.error.HTTPError as e:
            raise JobError(UNEXPECTED % ("ComfyUI has no %s node (HTTP %s)" % (loader, e.code)))
        except (urllib.error.URLError, OSError):
            raise JobError(COMFY_CLOSED)
        try:
            required = info[loader]["input"]["required"]
        except (KeyError, TypeError):
            raise JobError(UNEXPECTED % ("no %s node in its answer" % loader))
        for field, name in zip(fields, wanted):
            names = _options(required.get(field))
            if names is None:
                raise JobError(UNEXPECTED % ("%s.%s has an unknown shape" % (loader, field)))
            if name not in names and name not in missing:
                missing.append(name)
    return missing


def ace_step_graph(seconds, seed, prefix=None, ns=None):
    """ComfyUI API graph: ACE-Step 1.5 turbo, 8 steps -> FLAC from node 10."""
    seconds, seed = float(seconds), int(seed)
    return {
        "1": {"class_type": "UNETLoader", "inputs": {"unet_name": MODEL_FILES["UNETLoader"], "weight_dtype": "default"}},
        "2": {"class_type": "DualCLIPLoader", "inputs": {"clip_name1": MODEL_FILES["DualCLIPLoader"][0],
                                                         "clip_name2": MODEL_FILES["DualCLIPLoader"][1], "type": "ace"}},
        "3": {"class_type": "VAELoader", "inputs": {"vae_name": MODEL_FILES["VAELoader"]}},
        "4": {"class_type": "ModelSamplingAuraFlow", "inputs": {"model": ["1", 0], "shift": 3.0}},
        "5": {"class_type": "TextEncodeAceStepAudio1.5", "inputs": {
            "clip": ["2", 0], "tags": TAGS, "lyrics": "[Instrumental]", "seed": seed, "bpm": 70, "duration": seconds,
            "timesignature": "4", "language": "en", "keyscale": "C major", "generate_audio_codes": True,
            "cfg_scale": 2.0, "temperature": 0.85, "top_p": 0.9, "top_k": 0, "min_p": 0.0}},
        "6": {"class_type": "ConditioningZeroOut", "inputs": {"conditioning": ["5", 0]}},
        "7": {"class_type": "EmptyAceStep1.5LatentAudio", "inputs": {"seconds": seconds, "batch_size": 1}},
        "8": {"class_type": "KSampler", "inputs": {
            "model": ["4", 0], "positive": ["5", 0], "negative": ["6", 0], "latent_image": ["7", 0], "seed": seed,
            "steps": 8, "cfg": 1.0, "sampler_name": "euler", "scheduler": "simple", "denoise": 1.0}},
        "9": {"class_type": "VAEDecodeAudio", "inputs": {"samples": ["8", 0], "vae": ["3", 0]}},
        "10": {"class_type": "SaveAudioAdvanced", "inputs": {
            "audio": ["9", 0], "filename_prefix": prefix or (ns or DEFAULT_NAMESPACE) + "/name-reel-music", "format": "flac"}},
    }


def comfy_audio(comfy_url, graph, out_node, timeout, what, beat=None, sleep=time.sleep, ns=None):
    """Run a ComfyUI graph and return the bytes of the first audio file node `out_node` saved.
    beat() is called about every BEAT_SECONDS while waiting (it may raise to stop)."""
    comfy = comfy_url.rstrip("/")
    try:
        sub = http_json(comfy + "/prompt", {"prompt": graph, "client_id": comfy_client_id(ns)}, timeout=30)
    except urllib.error.HTTPError as e:
        raise JobError("ComfyUI refused the %s job: %s" % (what, e.read().decode("utf-8", "replace")[:300]))
    except Exception:
        raise JobError(COMFY_CLOSED)
    pid = sub.get("prompt_id")
    if not pid:
        raise JobError("ComfyUI did not accept the %s job: %s" % (what, json.dumps(sub)[:300]))
    t0 = last = time.time()
    while time.time() - t0 < timeout:
        sleep(POLL_SECONDS)
        if beat and time.time() - last >= BEAT_SECONDS:
            last = time.time()
            beat()
        try:
            entry = http_json(comfy + "/history/" + pid, timeout=15).get(pid)
        except Exception:
            raise JobError("ComfyUI stopped answering while making the %s. Is it still open?" % what)
        if not entry:
            continue
        status = entry.get("status", {})
        if status.get("status_str") == "error":
            raise JobError("ComfyUI failed while making the %s: %s" % (what, json.dumps(status.get("messages"))[:300]))
        if status.get("completed"):
            files = (entry.get("outputs", {}).get(out_node, {}) or {}).get("audio") or []
            if not files:
                raise JobError("ComfyUI finished without the %s." % what)
            a = files[0]
            q = urllib.parse.urlencode({"filename": a["filename"], "subfolder": a.get("subfolder", ""), "type": a.get("type", "output")})
            with urllib.request.urlopen(comfy + "/view?" + q, timeout=60) as r:
                return r.read()
    raise JobError("ComfyUI did not finish the %s within %d seconds." % (what, timeout))


def make_bed(comfy_url, seconds, seed, timeout, beat=None, ns=None):
    """FLAC bytes of a new ACE-Step bed `seconds` long. ns: the page's ComfyUI namespace (None = unique-names)."""
    return comfy_audio(comfy_url, ace_step_graph(seconds, seed, ns=ns), "10", timeout, "music", beat, ns=ns)
