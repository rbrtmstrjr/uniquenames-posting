# Name reel music: the ACE-Step graph, the model-file check and the ComfyUI audio fetch (fake HTTP).
import unittest
from unittest import mock

import reel_music as music
from render import JobError


class GraphTest(unittest.TestCase):
    def test_uses_the_three_model_files(self):
        g = music.ace_step_graph(12.5, 77)
        self.assertEqual(g["1"]["inputs"]["unet_name"], "acestep_v1.5_turbo.safetensors")
        self.assertEqual((g["2"]["inputs"]["clip_name1"], g["2"]["inputs"]["clip_name2"]),
                         ("qwen_0.6b_ace15.safetensors", "qwen_1.7b_ace15.safetensors"))
        self.assertEqual(g["3"]["inputs"]["vae_name"], "ace_1.5_vae.safetensors")
        self.assertEqual(g["5"]["inputs"]["tags"], music.TAGS)
        self.assertEqual((g["5"]["inputs"]["duration"], g["5"]["inputs"]["seed"]), (12.5, 77))
        self.assertEqual(g["7"]["inputs"]["seconds"], 12.5)
        self.assertEqual((g["10"]["class_type"], g["10"]["inputs"]["format"]), ("SaveAudioAdvanced", "flac"))


def object_info(unet, clips, vae):
    """A fake GET /object_info/<Loader> answering with the given file lists."""
    def get(url, body=None, timeout=30):
        if url.endswith("/UNETLoader"):
            return {"UNETLoader": {"input": {"required": {"unet_name": [unet]}}}}
        if url.endswith("/DualCLIPLoader"):
            return {"DualCLIPLoader": {"input": {"required": {"clip_name1": [clips], "clip_name2": [clips]}}}}
        if url.endswith("/VAELoader"):
            return {"VAELoader": {"input": {"required": {"vae_name": [vae]}}}}
        raise AssertionError(url)
    return get


class MissingModelsTest(unittest.TestCase):
    CLIPS = ["qwen_0.6b_ace15.safetensors", "qwen_1.7b_ace15.safetensors", "other.safetensors"]

    def test_all_there(self):
        get = object_info(["acestep_v1.5_turbo.safetensors"], self.CLIPS, ["ace_1.5_vae.safetensors"])
        self.assertEqual(music.missing_models("http://x/", get=get), [])

    def test_one_missing(self):
        get = object_info(["something_else.safetensors"], self.CLIPS, ["ace_1.5_vae.safetensors"])
        self.assertEqual(music.missing_models("http://x", get=get), ["acestep_v1.5_turbo.safetensors"])

    def test_several_missing(self):
        get = object_info([], ["qwen_0.6b_ace15.safetensors"], [])
        self.assertEqual(music.missing_models("http://x", get=get),
                         ["acestep_v1.5_turbo.safetensors", "qwen_1.7b_ace15.safetensors", "ace_1.5_vae.safetensors"])

    def test_newer_combo_shape(self):
        classic = object_info(["acestep_v1.5_turbo.safetensors"], self.CLIPS, ["ace_1.5_vae.safetensors"])

        def get(url, body=None, timeout=30):
            info = classic(url)
            loader = url.rsplit("/", 1)[1]
            req = info[loader]["input"]["required"]
            for k, v in req.items():
                req[k] = ["COMBO", {"options": v[0]}]
            return info
        self.assertEqual(music.missing_models("http://x", get=get), [])

    def test_unknown_node_is_not_comfy_closed(self):
        import io
        import urllib.error

        def get(url, body=None, timeout=30):
            raise urllib.error.HTTPError(url, 404, "nf", {}, io.BytesIO(b""))
        with self.assertRaises(JobError) as cm:
            music.missing_models("http://x", get=get)
        self.assertIn("doesn't understand", str(cm.exception))
        self.assertNotEqual(str(cm.exception), music.COMFY_CLOSED)

    def test_odd_shape(self):
        def get(url, body=None, timeout=30):
            return {}
        with self.assertRaises(JobError) as cm:
            music.missing_models("http://x", get=get)
        self.assertIn("doesn't understand", str(cm.exception))

    def test_comfy_closed(self):
        def get(url, body=None, timeout=30):
            raise OSError("refused")
        with self.assertRaises(JobError) as cm:
            music.missing_models("http://x", get=get)
        self.assertEqual(str(cm.exception), music.COMFY_CLOSED)


class ComfyAudioTest(unittest.TestCase):
    def run_it(self, history, timeout=60, beat=None):
        calls = []

        def fake_http(url, body=None, timeout=30):
            calls.append(url)
            if url.endswith("/prompt"):
                self.assertEqual(body["prompt"]["10"]["class_type"], "SaveAudioAdvanced")
                return {"prompt_id": "p1"}
            return history(len([c for c in calls if "/history/" in c]))

        view = mock.MagicMock()
        view.__enter__.return_value.read.return_value = b"fLaC"
        clock = [0.0]
        with mock.patch.object(music, "http_json", side_effect=fake_http), \
                mock.patch.object(music.time, "time", side_effect=lambda: clock[0]), \
                mock.patch.object(music.urllib.request, "urlopen", return_value=view) as uo:
            out = music.comfy_audio("http://x", music.ace_step_graph(5, 1), "10", timeout, "music", beat,
                                    sleep=lambda s: clock.__setitem__(0, clock[0] + 10))
        return out, uo

    def test_polls_beats_and_downloads(self):
        beats = []
        done = {"p1": {"status": {"status_str": "success", "completed": True},
                       "outputs": {"10": {"audio": [{"filename": "m.flac", "subfolder": "unique-names", "type": "output"}]}}}}
        out, uo = self.run_it(lambda n: done if n >= 4 else {}, beat=lambda: beats.append(1))
        self.assertEqual(out, b"fLaC")
        self.assertIn("filename=m.flac", uo.call_args[0][0])
        self.assertGreaterEqual(len(beats), 1)

    def test_error_and_timeout(self):
        with self.assertRaises(JobError) as cm:
            self.run_it(lambda n: {"p1": {"status": {"status_str": "error", "messages": ["no node"]}}})
        self.assertIn("failed while making the music", str(cm.exception))
        with self.assertRaises(JobError) as cm:
            self.run_it(lambda n: {}, timeout=30)
        self.assertIn("did not finish the music within 30 seconds", str(cm.exception))

    def test_comfy_down(self):
        with mock.patch.object(music, "http_json", side_effect=OSError("refused")):
            with self.assertRaises(JobError) as cm:
                music.make_bed("http://x", 5, 1, 30)
        self.assertEqual(str(cm.exception), music.COMFY_CLOSED)


if __name__ == "__main__":
    unittest.main()
