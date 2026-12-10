// HTTP surface for the judge harness: the five /v1 endpoints on plain node:http,
// no dependencies. createApp() returns an unstarted server so tests can bind it
// to a random port; src/server.ts is the process entry point.

import { createServer } from "node:http";
import type { IncomingMessage, Server, ServerResponse } from "node:http";
import { handleReply } from "./reply.ts";
import { store } from "./store.ts";
import { handleTick } from "./tick.ts";
import { SCOPES } from "./types.ts";
import type { Scope } from "./types.ts";

const START = Date.now();
const MAX_BODY = 600 * 1024; // judge caps context at 500 KB; leave headroom
const DEBUG = process.env.VERA_DEBUG === "1";

// Blank values in bot.env count as unset.
const env = (k: string) => process.env[k]?.trim() || undefined;
export const META = {
  team_name: env("TEAM_NAME") ?? "Sameer",
  team_members: (env("TEAM_MEMBERS") ?? "Sameer").split(",").map((s) => s.trim()).filter(Boolean),
  model: "deterministic rule engine (no LLM)",
  approach: "Trigger-kind router -> per-kind templates that pick one driving signal from merchant/category/customer context; rule-based reply state machine (auto-reply, intent hand-off, hostility, opt-out).",
  contact_email: env("CONTACT_EMAIL") ?? "",
  github: env("GITHUB") ?? "https://github.com/Sameer-choudhary-git/vera-ai",
  version: "1.1.0",
  submitted_at: env("SUBMITTED_AT") ?? "2026-12-09T00:00:00Z",
};

function send(res: ServerResponse, status: number, body: unknown) {
  const json = JSON.stringify(body);
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Content-Length": Buffer.byteLength(json) });
  res.end(json);
}

/** The request body as a JSON object. Anything else (null, a list, a bare string) reads as {}. */
function readJson(req: IncomingMessage): Promise<Record<string, any>> {
  return new Promise((resolve, reject) => {
    let size = 0, tooBig = false;
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => {
      size += c.length;
      if (size > MAX_BODY) { tooBig = true; chunks.length = 0; return; } // keep draining so the 413 reaches the client
      if (!tooBig) chunks.push(c);
    });
    req.on("end", () => {
      if (tooBig) return reject(Object.assign(new Error("payload too large"), { status: 413 }));
      if (!chunks.length) return resolve({});
      try {
        const v = JSON.parse(Buffer.concat(chunks).toString("utf8"));
        resolve(v && typeof v === "object" && !Array.isArray(v) ? v : {});
      } catch { reject(Object.assign(new Error("invalid JSON"), { status: 400 })); }
    });
    req.on("error", reject);
  });
}

let ackSeq = 0;

async function route(req: IncomingMessage, res: ServerResponse) {
  const path = (req.url ?? "/").split("?")[0].replace(/\/+$/, "") || "/";
  const method = req.method ?? "GET";

  if (method === "GET" && (path === "/v1/healthz" || path === "/healthz" || path === "/")) {
    return send(res, 200, { status: "ok", uptime_seconds: Math.floor((Date.now() - START) / 1000), contexts_loaded: store.counts() });
  }
  if (method === "GET" && path === "/v1/metadata") return send(res, 200, META);

  if (method === "POST" && path === "/v1/context") {
    const b = await readJson(req);
    if (!SCOPES.includes(b.scope)) return send(res, 400, { accepted: false, reason: "invalid_scope", details: `scope must be one of ${SCOPES.join(", ")}` });
    if (typeof b.context_id !== "string" || !b.context_id) return send(res, 400, { accepted: false, reason: "invalid_context_id", details: "context_id required" });
    if (!Number.isInteger(b.version)) return send(res, 400, { accepted: false, reason: "invalid_version", details: "version must be an integer" });
    if (!b.payload || typeof b.payload !== "object" || Array.isArray(b.payload)) return send(res, 400, { accepted: false, reason: "invalid_payload", details: "payload must be an object" });
    const r = store.put(b.scope as Scope, b.context_id, b.version, b.payload);
    if (!r.ok) return send(res, 409, { accepted: false, reason: "stale_version", current_version: r.current });
    return send(res, 200, { accepted: true, ack_id: `ack_${++ackSeq}_${b.context_id}_v${b.version}`, stored_at: new Date().toISOString() });
  }

  if (method === "POST" && path === "/v1/tick") {
    const b = await readJson(req);
    const avail = Array.isArray(b.available_triggers) ? b.available_triggers.filter((s: unknown) => typeof s === "string") : [];
    const { actions, skipped } = handleTick(b.now, avail);
    if (DEBUG && Object.keys(skipped).length) console.log("[tick] skipped", skipped);
    return send(res, 200, { actions });
  }

  if (method === "POST" && path === "/v1/reply") {
    const b = await readJson(req);
    if (typeof b.conversation_id !== "string" || typeof b.message !== "string") {
      return send(res, 400, { error: "conversation_id and message are required" });
    }
    const str = (v: unknown) => (typeof v === "string" && v ? v : null);
    const out = handleReply({
      conversation_id: b.conversation_id, message: b.message, merchant_id: str(b.merchant_id), customer_id: str(b.customer_id),
      from_role: str(b.from_role) ?? undefined, received_at: str(b.received_at) ?? undefined,
      turn_number: Number.isInteger(b.turn_number) ? b.turn_number : undefined,
    });
    if (DEBUG) console.log("[reply]", b.conversation_id, JSON.stringify(b.message), "->", out.action);
    return send(res, 200, out);
  }

  if (method === "POST" && path === "/v1/teardown") {
    store.clear();
    return send(res, 200, { ok: true });
  }

  send(res, 404, { error: "not found", path });
}

export function createApp(): Server {
  const server = createServer((req, res) => {
    route(req, res).catch((e: any) => {
      console.error("[error]", req.method, req.url, e?.message);
      if (!res.headersSent) send(res, e?.status ?? 500, { error: e?.message ?? "internal error" });
    });
  });
  server.keepAliveTimeout = 65_000; // longer than common load-balancer idle timeouts
  return server;
}
