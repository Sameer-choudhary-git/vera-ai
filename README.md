# Vera: merchant engagement engine

[![CI](https://github.com/Sameer-choudhary-git/vera-ai/actions/workflows/ci.yml/badge.svg)](https://github.com/Sameer-choudhary-git/vera-ai/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE)

My entry for the **magicpin Vera AI Challenge**, by Sameer (solo). **Live bot:** https://3-111-178-216.sslip.io (all `/v1/*` endpoints).

| Deliverable (brief §7) | File |
|---|---|
| `compose(category, merchant, trigger, customer) -> dict` | [`bot.py`](bot.py) |
| 30 test-pair messages | [`submission.jsonl`](submission.jsonl) (`python bot.py ../pack/expanded` rebuilds it byte for byte) |
| Multi-turn `respond(state, merchant_message)` | [`conversation_handlers.py`](conversation_handlers.py), also live as `POST /v1/reply` |

## Approach

A deterministic rule engine (TypeScript, zero runtime dependencies) behind the five judge endpoints; the Python entry points call the same engine. For each trigger it:

1. **Checks** that the trigger hasn't expired, the customer has opted in, nothing with the same suppression key has gone out, and the recipient hasn't opted out. If any check fails, it stays silent.
2. **Routes by trigger kind:** 34 kinds (26 merchant-facing, 8 customer-facing) map to 29 templates, with a grounded fallback for unseen kinds.
3. **Picks one driving signal**, not every fact. For example, a perf dip pairs the drop with the single most fixable cause: no live offer, then unverified profile, then stale posts, then click rate below peers.
4. **Writes it in the right voice:** "Dr. X" and clinical register for dentists, Hinglish where the merchant uses it, the customer's `language_pref`, and `merchant_on_behalf` for customer messages.
5. **Ends with one ask Vera carries out itself**, usually `Reply YES`, or two real slots for bookings.

Every number, date, price, name and citation comes from the pushed contexts. Facts that aren't in the trigger cite their source ("per magicpin peer data"). Category taboo words block a send, and jargon (CTR, GBP) is rewritten.

**Replies** go through a state machine: auto-reply (one note, then wait, then exit), opt-out, hostility, off-topic, commitment (deliver the draft at once, no more questions), objections (one honest answer from the merchant's own numbers), "later", and a 6-turn limit.

## Tradeoffs

- **No LLM, decided by measurement.** I built an optional LLM rewrite (temperature 0) behind a fact checker. In back-to-back runs of the local judge it scored **37.1/50** against the rules' **38.4/50**: the wording was smoother, but it trimmed the specific details the judge rewards most. Rules also guarantee determinism and no fabricated facts, and give ticks under 20 ms. The cost is less varied wording and plainer handling of trigger kinds nobody has seen.
- **Restraint over volume:** one message per recipient per tick, held triggers are retried for 3 ticks, and opt-outs are permanent.
- **In-memory state**, which the brief allows; `POST /v1/teardown` resets it.

## What additional context would help most

Real booking slots on every customer trigger; the merchant's past engagement by topic, to rotate what Vera talks about; and per-locality search volumes for stronger "N people near you searched X" hooks.

## Results

- **43.2/50 (86%)** on the challenge's own `judge_simulator.py` when the judge sees the full contexts, as the official judge does (brief §16). It scores 38.4/50 on the simulator's default prompt, which hides most context fields and so flags true facts as "fabricated".
- 31 TypeScript and 6 Python tests run in CI. Fuzzing 4,000 corrupted contexts and 7,700 random reply turns gives zero crashes and zero leaked placeholders.

## Run

```bash
npm start                 # HTTP bot on :8080 (Node 22.18+, no build step)
npm run check             # typecheck + TypeScript and Python tests
python bot.py ../pack/expanded > submission.jsonl
```

Architecture, API, the full test history and deployment notes are in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) and [DEPLOY.md](DEPLOY.md).
