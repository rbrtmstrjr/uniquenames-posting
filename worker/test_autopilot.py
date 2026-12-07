# Autopilot (2.9.0): claim_next_job says when a run is active; a pinger knocks on the website's tick route every 30 s
# from its own thread. 2.11.0: every runner claims through claim_next_job, so the flag always reaches the pinger.
# No network: the post function and the clock are fakes.
import shutil
import tempfile
import unittest
from unittest import mock

import autopilot
import jobs
import pages
from test_jobs import FakeRenderer
from test_one_claim import Base, OneClaimSupa


class Clock:
    def __init__(self, t=1000.0):
        self.t = t

    def __call__(self):
        return self.t


class PingerTest(unittest.TestCase):
    def setUp(self):
        self.clock = Clock()
        self.calls = []
        self.logs = []
        self.p = autopilot.AutopilotPinger("https://site.example/", "s" * 40, log=self.logs.append, clock=self.clock,
                                           post=lambda url, secret: self.calls.append((url, secret)) or {"ok": True, "ran": True, "status": "running"})

    def test_knocks_only_while_a_run_is_active_and_every_30_s(self):
        self.assertFalse(self.p.due())
        self.p.note(True)
        self.assertTrue(self.p.due())
        self.p.ping_once()
        self.assertEqual(self.calls, [("https://site.example/api/autopilot/tick", "s" * 40)])
        self.assertFalse(self.p.due())
        self.clock.t += 29
        self.assertFalse(self.p.due())
        self.clock.t += 1
        self.assertTrue(self.p.due())
        self.p.note(False)
        self.assertFalse(self.p.due())

    def test_a_failed_knock_is_logged_and_tried_again_later(self):
        def boom(url, secret):
            raise RuntimeError("HTTP 500")
        self.p.post = boom
        self.p.note(True)
        self.assertIsNone(self.p.ping_once())
        self.assertIn("Autopilot knock failed: HTTP 500", self.logs[-1])
        self.assertFalse(self.p.due())
        self.clock.t += 30
        self.assertTrue(self.p.due())

    def test_from_env_needs_both_keys(self):
        self.assertIsNone(autopilot.from_env({"AUTOPILOT_URL": "https://x"}))
        self.assertIsNone(autopilot.from_env({"AUTOPILOT_SECRET": "s"}))
        self.assertIsInstance(autopilot.from_env({"AUTOPILOT_URL": "https://x", "AUTOPILOT_SECRET": "s" * 40}), autopilot.AutopilotPinger)


class RunnerFlagTest(Base):
    def setUp(self):
        super().setUp()
        self.notes = []
        self.run_.autopilot = type("P", (), {"note": lambda _s, a: self.notes.append(a), "start": lambda _s: None})()

    def test_an_idle_answer_with_the_flag_is_no_job(self):
        self.supa.claims.append({"kind": "none", "autopilot": True})
        self.assertFalse(self.run_.tick())
        self.assertEqual(self.notes, [True])
        self.assertFalse(any("unknown job kind" in m for m in self.logs))

    def test_a_card_answer_carries_the_flag_and_null_means_no_run(self):
        from test_jobs import job
        self.supa.claims.append({"kind": "card", "job": job(), "autopilot": True})
        self.assertTrue(self.run_.tick())
        self.assertFalse(self.run_.tick())   # null answer
        self.assertEqual(self.notes, [True, False])

    def test_the_flag_reaches_the_pinger_from_a_cards_only_runner(self):
        # 2.11.0: before, a runner that made cards only never used claim_next_job (only one that also made videos did),
        # so the pinger never heard of a run and Autopilot stood still
        self.supa.claims += [{"kind": "none", "autopilot": True}, {"kind": "none", "autopilot": True}, None]
        for _ in range(3):
            self.assertFalse(self.run_.tick())
        self.assertEqual(self.notes, [True, True, False])
        self.assertEqual(self.supa.rpcs, ["claim_next_job"] * 3)

    def test_version(self):
        self.assertEqual(jobs.VERSION, "2.12.0")


class BuiltRunnerTest(unittest.TestCase):
    """The runner main.py builds (pages.build_runner) hears of an Autopilot run and arms its pinger."""

    def setUp(self):
        self.here = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, self.here, True)
        p = mock.patch("jobs.time.sleep")
        p.start()
        self.addCleanup(p.stop)

    def test_the_built_runner_claims_through_claim_next_job_and_arms_the_pinger(self):
        base = {"SUPABASE_URL": "https://un.supabase.co", "SUPABASE_SERVICE_ROLE_KEY": "k",
                "AUTOPILOT_URL": "https://site.example", "AUTOPILOT_SECRET": "s" * 40}
        (page,), _ = pages.discover_pages(self.here, dict(base))
        r = pages.build_runner(page, dict(base), lambda m: None)
        self.assertIsInstance(r.autopilot, autopilot.AutopilotPinger)
        r.supa, r.renderer = OneClaimSupa(), FakeRenderer()     # no network, no ComfyUI
        r.supa.claims.append({"kind": "none", "autopilot": True})
        self.assertFalse(r.autopilot.active())
        self.assertFalse(r.tick())
        self.assertEqual(r.supa.rpcs, ["claim_next_job"])
        self.assertTrue(r.autopilot.active())                 # its thread now knocks every 30 s


if __name__ == "__main__":
    unittest.main()
