# Vera message engine (magicpin AI Challenge)

By **Sameer** (solo) · Code: [github.com/Sameer-choudhary-git/vera-ai](https://github.com/Sameer-choudhary-git/vera-ai) · Live bot: https://3-111-178-216.sslip.io

A deterministic `compose(category, merchant, trigger, customer?)` engine behind the five judge endpoints. TypeScript on Node ≥ 22.18 (runs `.ts` directly), zero runtime dependencies.

## Approach

**Route by trigger kind, then pick one signal.** Each trigger kind (`research_digest`, `perf_dip`, `recall_due`, … 26 merchant-facing and 8 customer-facing, including the brief's external kinds `weather_heatwave`, `local_news_event`, `category_trend_movement` and `unplanned_slot_open`) has its own template in `src/compose/`. A template doesn't list every fact. It chooses the single driver for *this* moment and supports it with at most one or two merchant facts:

- **Perf dip:** the drop, plus the *most fixable cause* found in the merchant's own state (no live offer → unverified profile → stale posts → CTR below peer), plus the one fix Vera will do.
- **Competitor opened:** "don't price-match", leaning on the merchant's own strongest review theme.
- **IPL on a Saturday:** a contrarian call backed by the category digest, and it notices that the merchant's BOGO offer only runs Tue–Thu.
- **Chronic refill:** cross-checks the molecules against an active recall in the category digest.

**Grounded or silent.** Every number, date, price, name and citation comes from the pushed contexts. When a template lacks the data it needs (no competitor name, no festival date, no medicines listed), it declines and a generic composer takes over. That composer still says *why now* from the trigger kind itself ("a new competitor has opened near Indiranagar"), never inventing a name or a number, then uses only the merchant's real 30-day numbers. Customers without consent, and expired triggers, are skipped.

**Voice.** Dentists get "Dr. X" and clinical wording. Hindi-speaking merchants in Hindi code-mix categories get Hinglish CTAs. Customer messages follow `language_pref` (Hinglish, Romanized Hindi, or a native greeting) and are sent as `merchant_on_behalf`. Category taboo words block a send.

**One CTA, last line.** Usually a binary `Reply YES` for an action Vera executes itself (effort externalised). Booking flows may offer two real slots.

## Conversations (`src/reply.ts`)

A deterministic state machine, checked in this priority order:

1. **Auto-reply.** Caught by pattern, or by verbatim repeats even across conversation ids. Vera sends one note to the owner, then waits 24h, then ends.
2. **Opt-out** ends the conversation.
3. **Hostility** gets one apology with a STOP option; repeated hostility ends the conversation.
4. **Off-topic** (e.g. GST) gets a one-line decline, then a redirect to the open action; a second off-topic ask ends politely.
5. **"Yes / let's do it"** switches straight to *action mode* and delivers the artifact (post draft, checklist, recall list, booking confirmation). No more qualifying questions.
6. **Objections** ("too expensive", "already tried", "no time", "will it work?") get one honest answer built on the merchant's own numbers, plus a smaller first step. A second pushback ends the conversation.
7. **"Later"** waits as long as the merchant asked (30 min for "busy", until 6pm for "evening", ~10am IST for "tomorrow", N for "in N hours"). **"Not interested"** ends. After 6 bot turns without a decision, Vera closes.

Language is detected per turn, and bodies are never repeated within a conversation.

## Submission file

`node scripts/build-submission.ts ../pack/expanded submission.jsonl` writes the brief's `submission.jsonl`: one line per canonical test pair (30), straight from `compose()`, byte-identical on every run.

## Tradeoffs

- **No LLM.** That gives guaranteed determinism, no hallucination, and <20 ms ticks. The cost is less varied prose and weaker handling of trigger kinds nobody has seen. The generic fallback is safe but plain. A natural next step is an LLM rewrite at temperature 0 with a validator that rejects any number not present in the input.
- **Restraint.** One message per recipient per tick; a trigger held back for that reason is retried for up to 3 ticks, then dropped. Suppression keys are never re-sent, and a STOP blocks all further proactive sends to that recipient.
- **Clock.** Triggers the judge lists as active are composed against the dataset's own timeline (last conversation timestamp before expiry), so day counts match the payload the judge reads.
- **In-memory state** (allowed by the brief). `POST /v1/teardown` wipes it.

## What extra context would help most

Real booking slots for every customer trigger, the merchant's past message engagement per topic (to rotate the conversation portfolio), and per-locality search volumes for stronger "N people near you searched X" hooks.

## Run

```bash
npm install          # dev-only: typescript for `npm run typecheck`
npm start            # PORT=8080 by default
npm run selftest     # offline: compose every seed trigger + replay scenarios
node scripts/http-smoke.ts http://localhost:8080 ../pack/expanded   # judge-style HTTP checks
```

Configure `/v1/metadata` with the `TEAM_NAME`, `TEAM_MEMBERS` and `CONTACT_EMAIL` environment variables.

## Deploy

Any host with Node 22.18+ and a public URL works; nothing to install or build. For a server with Docker, `docker-compose.yml` runs the bot behind Caddy (HTTPS on 443 only), and `deploy/deploy.sh` does it in one command. See [DEPLOY.md](DEPLOY.md). Submit the base URL; the judge calls `/v1/*`.
