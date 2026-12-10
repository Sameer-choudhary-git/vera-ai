"""Vera composer: the `bot.py` entry point from the challenge brief, section 7.1.

    from bot import compose
    msg = compose(category, merchant, trigger, customer)   # customer may be None

The engine itself is the TypeScript rule engine in src/compose/ (the same code the
live HTTP bot runs). This module hands the four context dicts to it and returns its
answer, so the Python entry point and the deployed bot always agree.

- Deterministic: no LLM and no randomness; same inputs give the same output, and
  running it over the 30 test pairs reproduces submission.jsonl byte for byte.
- Fast: under 1 s per call (mostly Node start-up), far inside the 30 s limit.
- Needs Node.js 22.18+ on PATH (or set VERA_NODE to the node binary). No pip packages.
"""

from __future__ import annotations

import json
import os
import subprocess
from pathlib import Path
from typing import Any, Optional

ROOT = Path(__file__).resolve().parent
_CLI = ROOT / "scripts" / "cli.ts"
_NODE = os.environ.get("VERA_NODE", "node")
_TIMEOUT_S = 25  # the brief allows 30 s per call


def _run(request: dict[str, Any]) -> dict[str, Any]:
    try:
        proc = subprocess.run(
            [_NODE, str(_CLI)],
            input=json.dumps(request, ensure_ascii=False).encode("utf-8"),
            capture_output=True,
            timeout=_TIMEOUT_S,
            cwd=ROOT,
        )
    except FileNotFoundError as e:
        raise RuntimeError("Node.js 22.18+ is required: install it or set VERA_NODE") from e
    if proc.returncode != 0:
        raise RuntimeError(f"engine failed: {proc.stderr.decode('utf-8', 'replace').strip()}")
    return json.loads(proc.stdout.decode("utf-8"))


def compose(category: dict, merchant: dict, trigger: dict, customer: Optional[dict] = None) -> dict:
    """Compose one message from the 4 contexts.

    Returns a dict with keys: body, cta, send_as, suppression_key, rationale.
    When there is nothing grounded or permitted to say (e.g. the customer has not
    opted in), body is "" and the rationale says why: restraint over spam.
    """
    return _run({"op": "compose", "category": category, "merchant": merchant,
                 "trigger": trigger, "customer": customer})


if __name__ == "__main__":
    # Rebuild submission.jsonl from the expanded dataset:
    #   python bot.py ../pack/expanded > submission.jsonl
    import sys

    data = Path(sys.argv[1] if len(sys.argv) > 1 else ROOT.parent / "pack" / "expanded")

    def load_dir(sub: str, key: str) -> dict[str, dict]:
        out = {}
        for f in sorted((data / sub).glob("*.json")):
            obj = json.loads(f.read_text(encoding="utf-8"))
            out[obj[key]] = obj
        return out

    categories = load_dir("categories", "slug")
    merchants = load_dir("merchants", "merchant_id")
    customers = load_dir("customers", "customer_id")
    triggers = load_dir("triggers", "id")
    pairs = json.loads((data / "test_pairs.json").read_text(encoding="utf-8"))["pairs"]

    sys.stdout.reconfigure(encoding="utf-8", newline="\n")
    for p in pairs:
        m = merchants[p["merchant_id"]]
        msg = compose(categories[m["category_slug"]], m, triggers[p["trigger_id"]],
                      customers.get(p["customer_id"]) if p.get("customer_id") else None)
        print(json.dumps({"test_id": p["test_id"], **msg}, ensure_ascii=False, separators=(",", ":")))
