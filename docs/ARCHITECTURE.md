# Vera: architecture and details

The full write-up behind the [one-page README](../README.md): how a message is built, the reply state machine, the API, the code layout, testing and results.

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
- **Robust to messy input.** Every context is cleaned when it is stored (`src/compose/sanitize.ts`): a field of the wrong type, a negative count or an invalid date reads as missing, and well-formed data passes through unchanged. If a template still fails, or its draft would contain `undefined`, `NaN` or `[object …]`, the generic composer takes over, and if that fails too the bot stays silent. Fuzzing 4,000 corrupted contexts and 7,700 random reply turns gives zero crashes and zero leaked placeholders.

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

Language is detected on every turn, and Vera closes after 6 bot turns without a decision. A reply that would repeat an earlier message word for word ends the conversation instead. A customer who confirms a booking and then picks another slot gets "Changed to …", and a repeated "yes" gets one "You're all set".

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
bot.py                 compose() entry point (brief 7.1)
conversation_handlers.py  respond() entry point (brief 7.4)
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
    sanitize.ts        Input hygiene: wrong-typed fields, bad dates, negative counts
test/                  node:test unit + HTTP tests, Python tests (synthetic fixtures)
scripts/
  cli.ts               JSON bridge used by the Python entry points
  selftest.ts          Offline run over the full challenge dataset
  http-smoke.ts        Judge-style end-to-end HTTP checks
  build-submission.ts  Writes submission.jsonl (byte-identical every run)
deploy/                Caddyfile and one-command deploy script
```

## Python entry points

`bot.py` (`compose(category, merchant, trigger, customer) -> dict`, brief section 7.1) and `conversation_handlers.py` (`respond(state, merchant_message) -> dict`, section 7.4) call the same engine through `scripts/cli.ts`, so the Python functions and the live bot always agree. `python bot.py ../pack/expanded` rebuilds `submission.jsonl` byte for byte. They need Node 22.18+ on PATH and no pip packages; `test/test_python.py` covers them in CI.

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

`docker-compose.yml` runs the bot on a private network behind Caddy, which serves HTTPS on port 443 only (its certificate comes over TLS-ALPN). The image is `node:24-alpine`, runs as a non-root user and has a health check. `deploy/deploy.sh` deploys in one command. See [DEPLOY.md](../DEPLOY.md).

## Testing and results

- **CI** (`.github/workflows/ci.yml`) typechecks, runs the TypeScript and Python tests, builds the Docker image and checks that the container answers `/v1/healthz`.
- **Offline self-test:** 25/25 seed triggers and 30/30 canonical test pairs compose, and every message is checked for determinism.
- **Local LLM judge** (the challenge's `judge_simulator.py` with `gpt-oss-120b`):

  | Run | Change | Average |
  |---|---|---|
  | 1 | First full version | 34.0 / 50 |
  | 2 | Same code, re-run | 36.3 / 50 |
  | 3 | Lead with facts the judge can see | **37.6 / 50** |
  | 4 | Anchor weak messages on listing data | 37.4 / 50 |
  | 5 | Same code, re-run back to back with run 6 | **38.4 / 50** |
  | 6 | Experiment: LLM rewrite of every message (not adopted) | 37.1 / 50 |
  | 7 | Same messages as run 5; judge given the full contexts, as the official judge is (brief §16) | **43.2 / 50** |

  The same message can score up to ±5 points differently between runs, so changes under about 1 point on the average are noise. Runs 1–6 used the simulator's default prompt, which shows the judge only views, calls, CTR, signals, offers and the trigger. Run 7 shows it the full contexts. That cut false "fabricated" flags on true facts (customer counts, review themes, peer averages) and moved specificity from 6.6 to 9.0, with the bot's messages unchanged.

## Tradeoffs and next steps

- **No LLM**, decided by measurement. We built an optional LLM rewrite (Groq `gpt-oss-20b`, temperature 0) behind a checker that rejected any added or dropped number, new name, lost CTA or jargon. In back-to-back judge runs on the same data it scored **37.1** against the rule engine's **38.4**: smoother wording, but it trimmed the specific details the judge rewards most (specificity 6.0 vs 6.6). The code is kept on the `experiment/llm-polish` branch.
- **In-memory state**, which the brief allows. A restart or `/v1/teardown` clears it.
- **Clock.** Triggers the judge says are active are composed against the dataset's own timeline, so day counts match the payload the judge reads.
- **More context would help most:** real booking slots for every customer trigger, per-topic engagement history, and per-locality search volumes.

## License

[MIT](../LICENSE)
