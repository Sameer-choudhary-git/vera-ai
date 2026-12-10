"""Tests for the Python entry points (brief section 7.1 and 7.4). Standard library only:

    python -m unittest discover -s test -p "test_*.py"
"""

import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from bot import compose  # noqa: E402
from conversation_handlers import respond  # noqa: E402

CATEGORY = {"slug": "dentists", "voice": {"tone": "peer_clinical", "vocab_taboo": ["guaranteed"]},
            "peer_stats": {"avg_calls_30d": 12, "avg_ctr": 0.03}}
MERCHANT = {
    "merchant_id": "m_py", "category_slug": "dentists",
    "identity": {"name": "Smile Care Clinic", "locality": "Baner", "verified": True, "languages": ["en"], "owner_first_name": "Asha"},
    "performance": {"views": 2000, "calls": 10, "ctr": 0.02, "delta_7d": {"calls_pct": -0.4}},
    "offers": [{"title": "Dental Cleaning @ ₹299", "status": "active"}],
    "signals": ["stale_posts:20d"],
    "review_themes": [{"theme": "gentle_treatment", "sentiment": "pos", "occurrences_30d": 5, "common_quote": "very gentle"}],
}
TRIGGER = {"id": "trg_py", "scope": "merchant", "kind": "perf_dip", "merchant_id": "m_py",
           "payload": {"metric": "calls", "delta_pct": -0.4, "window": "7d", "vs_baseline": 10},
           "suppression_key": "perf_dip:m_py", "expires_at": "2026-05-10T00:00:00Z"}
CUSTOMER_NO_CONSENT = {"customer_id": "c_py", "identity": {"name": "Ravi"}, "preferences": {"reminder_opt_in": False}}
RECALL = {"id": "trg_recall_py", "scope": "customer", "kind": "recall_due", "merchant_id": "m_py", "customer_id": "c_py",
          "payload": {"service_due": "6_month_cleaning"}, "suppression_key": "recall:c_py"}


class ComposeTest(unittest.TestCase):
    def test_returns_the_brief_shape(self):
        msg = compose(CATEGORY, MERCHANT, TRIGGER, None)
        self.assertEqual(set(msg), {"body", "cta", "send_as", "suppression_key", "rationale"})
        self.assertTrue(msg["body"].startswith("Dr. Asha, calls are down 40%"))
        self.assertEqual(msg["send_as"], "vera")

    def test_is_deterministic(self):
        self.assertEqual(compose(CATEGORY, MERCHANT, TRIGGER, None), compose(CATEGORY, MERCHANT, TRIGGER, None))

    def test_stays_silent_without_consent(self):
        msg = compose(CATEGORY, MERCHANT, RECALL, CUSTOMER_NO_CONSENT)
        self.assertEqual(msg["body"], "")
        self.assertIn("not opted in", msg["rationale"])


class RespondTest(unittest.TestCase):
    def state(self, *merchant_turns):
        opening = compose(CATEGORY, MERCHANT, TRIGGER, None)["body"]
        turns = [{"from": "bot", "body": opening}] + [{"from": "merchant", "body": t} for t in merchant_turns]
        return {"category": CATEGORY, "merchant": MERCHANT, "trigger": TRIGGER, "turns": turns}

    def test_commit_delivers_the_offered_drafts(self):
        r = respond(self.state(), "Ok lets do it")
        self.assertEqual(r["action"], "send")
        self.assertIn("1) ", r["body"])
        self.assertIn("3) ", r["body"])

    def test_second_auto_reply_backs_off(self):
        auto = "Thank you for contacting us! Our team will respond shortly."
        self.assertEqual(respond(self.state(), auto)["action"], "send")
        self.assertNotEqual(respond(self.state(auto), auto)["action"], "send")

    def test_opt_out_ends(self):
        self.assertEqual(respond(self.state(), "STOP")["action"], "end")


if __name__ == "__main__":
    unittest.main()
