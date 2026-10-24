// WebSocket load, driven by bench/suites/server/src/k6.ts. Every VU holds one connection.
// SCENARIO=echo: each VU sends {"id":n,"text":"hello"}, waits for the same text back, then
// sends the next, for DURATION_MS. SCENARIO=broadcast: every VU is in one room and only VU 1
// sends {"id":n,"sentAt":ms}, the next once its own copy is back; receivers time each delivery.
import exec from "k6/execution";
import { Counter, Rate, Trend } from "k6/metrics";
import { WebSocket } from "k6/websockets";

// oxlint-disable-next-line no-undef -- k6 injects __ENV; the script runs in k6, not Node or Bun.
const env = __ENV;
const url = env.URL;
const durationMs = Number(env.DURATION_MS);
// Broadcast only: time for every client to join the room before VU 1 starts sending.
const settleMs = Number(env.SETTLE_MS ?? 0);
// Time for the last replies and deliveries to arrive before the connections close, and
// how long the broadcast sender waits for its own copy before counting it lost.
const DRAIN_MS = 500;

export const options = {
  summaryTrendStats: ["med", "p(99)"],
  scenarios: {
    load: {
      executor: "per-vu-iterations",
      vus: Number(env.VUS),
      iterations: 1,
      maxDuration: `${Math.ceil((settleMs + durationMs + DRAIN_MS) / 1000) + 30}s`,
    },
  },
};

// Successful round trips (echo) or deliveries (broadcast).
const messages = new Counter("ws_messages");
const latency = new Trend("ws_latency", true);
// True per failed connection, mismatched reply or missed delivery; false per success.
const errors = new Rate("ws_errors");

// Date.now() has whole milliseconds, too coarse for a local round trip. This clock has
// microseconds and is one clock for every VU, so a receiver can time a sender's message.
function now() {
  return exec.instance.currentTestRunDuration;
}

function echo() {
  const ws = new WebSocket(url);
  let id = 0;
  let expected = "";
  let sentAt = 0;
  let stopAt = 0;
  let finished = false;

  function finish(failed) {
    if (finished) return;
    finished = true;
    if (failed) errors.add(true);
    ws.close();
  }

  function next() {
    if (now() >= stopAt) {
      finish(false);
      return;
    }
    id += 1;
    expected = JSON.stringify({ id, text: "hello" });
    sentAt = now();
    ws.send(expected);
  }

  ws.onopen = () => {
    stopAt = now() + durationMs;
    // A reply still outstanding when the window and the drain are over never came.
    setTimeout(() => finish(true), durationMs + DRAIN_MS);
    next();
  };
  ws.onmessage = (event) => {
    if (finished) return;
    const at = now();
    const matched = event.data === expected;
    errors.add(!matched);
    if (matched) {
      messages.add(1);
      latency.add(at - sentAt);
    }
    next();
  };
  ws.onerror = () => finish(true);
  ws.onclose = () => finish(true);
}

function broadcast() {
  const sender = exec.vu.idInTest === 1;
  const ws = new WebSocket(url);
  let lastId = 0;
  let sentId = 0;
  let stopAt = 0;
  let finished = false;
  let stall = null;

  function finish(failed) {
    if (finished) return;
    finished = true;
    if (failed) errors.add(true);
    // The sender's last message never came back to it.
    if (sender && sentId > lastId) errors.add(true);
    clearTimeout(stall);
    ws.close();
  }

  function send() {
    if (finished || now() >= stopAt) return;
    sentId += 1;
    ws.send(JSON.stringify({ id: sentId, sentAt: now() }));
    stall = setTimeout(giveUp, DRAIN_MS);
  }

  // The sender's own copy is lost: one error, then it carries on, so the window still
  // measures the rest instead of ending in silence with nothing counted.
  function giveUp() {
    if (finished) return;
    errors.add(true);
    lastId = sentId;
    send();
  }

  ws.onopen = () => {
    if (sender) {
      setTimeout(() => {
        stopAt = now() + durationMs;
        send();
      }, settleMs);
    }
    setTimeout(() => finish(false), settleMs + durationMs + DRAIN_MS);
  };
  ws.onmessage = (event) => {
    if (finished) return;
    const at = now();
    let message = null;
    try {
      message = JSON.parse(event.data);
    } catch {
      message = null;
    }
    if (
      message === null ||
      typeof message.id !== "number" ||
      typeof message.sentAt !== "number" ||
      message.id <= lastId
    ) {
      errors.add(true);
      return;
    }
    // Every id between the last one and this one was sent to the room and never arrived here.
    for (let missed = lastId + 1; missed < message.id; missed++) errors.add(true);
    lastId = message.id;
    errors.add(false);
    messages.add(1);
    latency.add(at - message.sentAt);
    if (sender && message.id === sentId) {
      clearTimeout(stall);
      send();
    }
  };
  ws.onerror = () => finish(true);
  ws.onclose = () => finish(true);
}

export default function () {
  if (env.SCENARIO === "broadcast") broadcast();
  else echo();
}
