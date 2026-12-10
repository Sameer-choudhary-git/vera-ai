"""Multi-turn handling: the optional `conversation_handlers.py` from the challenge brief, section 7.4.

    from conversation_handlers import respond
    reply = respond(state, "Ok lets do it. Whats next?")
    # {"action": "send", "body": "Done, Dr. Meera. Here are the drafts ...", "cta": "...", "rationale": "..."}

`respond` runs the same reply state machine as the live bot's POST /v1/reply
(src/reply.ts). In priority order it handles auto-replies, opt-outs, hostility,
off-topic asks, commitment (switch to action and deliver), objections, "later" and
"not interested", and it closes after 6 bot turns without a decision.

The call is stateless: earlier merchant turns in `state["turns"]` are replayed in
order first, so counters such as "second auto-reply" or "second objection" behave
exactly as in a live conversation.
"""

from __future__ import annotations

from typing import Literal, Optional, TypedDict

from bot import _run


class ConversationState(TypedDict, total=False):
    """Everything the reply engine needs. Only `merchant` and `turns` are required."""

    conversation_id: str
    category: dict            # CategoryContext
    merchant: dict            # MerchantContext
    trigger: Optional[dict]   # TriggerContext that opened the conversation
    customer: Optional[dict]  # CustomerContext, for customer-facing conversations
    turns: list[dict]         # [{"from": "bot", "body": "..."}, {"from": "merchant", "body": "..."}, ...]
    offer_action: str         # what Vera offered; inferred from the trigger when absent
    received_at: str          # ISO time of the new message (used for "later" waits)


class Reply(TypedDict, total=False):
    action: Literal["send", "wait", "end"]
    body: str
    cta: str
    wait_seconds: int
    rationale: str


def respond(state: ConversationState, merchant_message: str) -> Reply:
    """Given the conversation so far + the merchant's latest message, produce the reply."""
    return _run({"op": "respond", "state": state, "merchant_message": merchant_message})  # type: ignore[return-value]
