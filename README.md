# Vera: merchant engagement engine

[![CI](https://github.com/Sameer-choudhary-git/vera-ai/actions/workflows/ci.yml/badge.svg)](https://github.com/Sameer-choudhary-git/vera-ai/actions/workflows/ci.yml)
![Node](https://img.shields.io/badge/node-%E2%89%A522.18-339933?logo=node.js&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178C6?logo=typescript&logoColor=white)
![Runtime deps](https://img.shields.io/badge/runtime%20dependencies-0-brightgreen)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE)

My entry for the **magicpin Vera AI Challenge**. Vera is a WhatsApp assistant for local merchants: dentists, salons, restaurants, gyms and pharmacies. It decides **what to say, to whom and why now**, then handles the merchant's replies until there is an outcome.

**Live bot:** https://3-111-178-216.sslip.io · **Author:** Sameer (solo)

| | |
|---|---|
| **Engine** | Deterministic rule engine: no LLM at runtime, the same input always gives the same message |
| **Coverage** | 26 merchant-facing and 8 customer-facing trigger kinds, plus a grounded fallback for unknown kinds |
| **Speed** | Under 20 ms per tick; zero runtime dependencies |
| **Quality** | Local LLM-judge average **37.6 / 50 (75%)** across 30 canonical test pairs (the one public score we found is 72%) |
| **Tests** | 26 unit + HTTP tests in CI, offline self-test over the full dataset, and a judge-style HTTP smoke test |

---

## How it works

```mermaid
flowchart LR
    J[Judge harness] -- "POST /v1/context" --> S[(In-memory store<br/>versioned contexts)]
    J -- "POST /v1/tick" --> T[Tick planner]
    T --> C{compose}
    S --> C
    C -- "trigger kind" --> K[Per-kind template]
    C -- "unknown kind or<br/>missing data" --> G[Grounded fallback]
    K --> V[Guards: consent, expiry,<br/>taboo words, jargon]
    G --> V
    V --> A[Message + CTA + rationale]
    J -- "POST /v1/reply" --> R[Reply state machine]
    S --> R
```

1. **Context.** The judge pushes category, merchant, customer and trigger contexts. Each one carries a version: a stale version gets `409`, and the same version is a no-op.
2. **Tick.** For each active trigger, the planner calls `compose(category, merchant, trigger, customer?)`. It enforces one message per recipient per tick. A trigger held back for that reason is retried for 3 ticks. Suppression keys are never re-sent, and opt-outs are honoured.
3. **Compose.** A template for the trigger kind picks **one driving signal** for this moment, adds at most one or two supporting facts, and ends with **one call to action** that Vera carries out itself.
4. **Reply.** A deterministic state machine classifies each incoming message and acts on it (see [Conversations](#conversations)).

### Design principles

- **Grounded or silent.** Every number, date, price, name and citation comes from the pushed contexts, and facts that aren't in the trigger cite their source ("per magicpin peer data"). When a template lacks the data it needs, it declines and the fallback says only what it can back up.
- **One signal, one ask.** A template doesn't list every fact. It picks the most fixable cause:
  - perf dip → no live offer, unverified profile, stale posts, or click rate below peers;
  - competitor opened → don't price-match, lean on your best review theme;
  - chronic refill → cross-check the medicines against an active recall.
- **The right voice.** Dentists are greeted "Dr. X" in clinical register. Hindi-speaking merchants get Hinglish. Customer messages follow `language_pref` and are sent as `merchant_on_behalf`. A category's taboo words block a send.
- **Plain language.** Internal jargon (CTR, GBP, YoY) is rewritten before sending.

## Conversations

`src/reply.ts` checks each reply against these rules, in priority order:

| # | Situation | What Vera does |
|---|---|---|
| 1 | Auto-reply (pattern or verbatim repeat) | One note for the owner, then wait 24 h, then end |
| 2 | Opt-out ("stop", "band karo") | End, and block all future proactive sends |
| 3 | Hostility | One apology with a STOP option; end if it repeats |
| 4 | Off-topic (GST, loans…) | Decline in one line and redirect; a second off-topic ask ends it |
| 5 | Commitment ("yes", "kar do") | Switch to action mode and deliver the post draft, checklist or booking. No more questions |
| 6 | Objection (price, "already tried", no time, doubt) | One honest answer from the merchant's own numbers, plus a smaller first step |
| 7 | "Later" / "not interested" | Wait as long as asked (30 min, evening, tomorrow ~10am) / end |

Language is detected on every turn, a body is never repeated within a conversation, and Vera closes after 6 bot turns without a decision.

## API

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/v1/healthz` | Liveness, uptime, and context counts per scope |
| `GET` | `/v1/metadata` | Team, approach and version |
| `POST` | `/v1/context` | Store a versioned context (`category` · `merchant` · `customer` · `trigger`) |
| `POST` | `/v1/tick` | Return the messages to send now for `available_triggers` |
| `POST` | `/v1/reply` | Return the next action for an incoming message: `send`, `wait` or `end` |
| `POST` | `/v1/teardown` | Wipe all state |

Bad input gets `400`, stale versions `409`, bodies over 600 KB `413`, and unknown routes `404`, always with a JSON error.

## Project layout

```
src/
  app.ts               HTTP routes and validation (createApp, no side effects)
  server.ts            Process entry point, graceful shutdown
  store.ts             Versioned in-memory contexts and conversation state
  tick.ts              Trigger planning: limits, retries, suppression
  reply.ts             Reply classifier and conversation state machine
  compose/
    index.ts           compose(): routing, guards, jargon rewrite
    merchant.ts        Merchant-facing templates and the grounded fallback
    customer.ts        Customer-facing templates (sent as the merchant)
    context.ts         Per-message context assembly
    helpers.ts         Formatting, dates, language, peer comparisons
test/                  node:test unit and HTTP tests (synthetic fixtures)
scripts/
  selftest.ts          Offline run over the full challenge dataset
  http-smoke.ts        Judge-style end-to-end HTTP checks
  build-submission.ts  Writes submission.jsonl (byte-identical every run)
deploy/                Caddyfile and one-command deploy script
```

## Getting started

Requires Node 22.18+ (Node 24 recommended). Node runs the TypeScript directly, so there's no build step.

```bash
npm install          # dev tools only (typescript, @types/node)
npm start            # http://localhost:8080
npm run check        # typecheck + tests
```

With the challenge pack checked out next to this repo (`../pack`):

```bash
npm run selftest            # compose every seed trigger and replay conversation scenarios
npm run smoke               # end-to-end HTTP checks against a running bot
npm run build:submission    # regenerate submission.jsonl
```

### Configuration

| Variable | Default | Purpose |
|---|---|---|
| `PORT` / `HOST` | `8080` / `0.0.0.0` | Listen address |
| `TEAM_NAME`, `TEAM_MEMBERS`, `CONTACT_EMAIL`, `SUBMITTED_AT` | | Values reported by `/v1/metadata` |
| `VERA_DEBUG` | off | Set to `1` to log skipped triggers and reply intents |

## Deployment

`docker-compose.yml` runs the bot on a private network behind Caddy, which serves HTTPS on port 443 only (its certificate comes over TLS-ALPN). The image is `node:24-alpine`, runs as a non-root user and has a health check. `deploy/deploy.sh` deploys in one command. See [DEPLOY.md](DEPLOY.md).

## Testing and results

- **CI** (`.github/workflows/ci.yml`) typechecks, runs the test suite, builds the Docker image and checks that the container answers `/v1/healthz`.
- **Offline self-test:** 25/25 seed triggers and 30/30 canonical test pairs compose, and every message is checked for determinism.
- **Local LLM judge** (the challenge's `judge_simulator.py` with `gpt-oss-120b`):

  | Run | Change | Average |
  |---|---|---|
  | 1 | First full version | 34.0 / 50 |
  | 2 | Same code, re-run | 36.3 / 50 |
  | 3 | Lead with facts the judge can see | **37.6 / 50** |
  | 4 | Anchor weak messages on listing data | 37.4 / 50 |

  The same message can score up to ±5 points differently between runs, so changes under about 1 point on the average are noise.

## Tradeoffs and next steps

- **No LLM** gives determinism, no hallucination and fast ticks. The cost is less varied wording. The natural next step is an LLM rewrite at temperature 0, behind a validator that rejects any number not found in the input.
- **In-memory state**, which the brief allows. A restart or `/v1/teardown` clears it.
- **Clock.** Triggers the judge says are active are composed against the dataset's own timeline, so day counts match the payload the judge reads.
- **More context would help most:** real booking slots for every customer trigger, per-topic engagement history, and per-locality search volumes.

## License

[MIT](LICENSE)
