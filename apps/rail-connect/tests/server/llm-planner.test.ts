import { afterAll, beforeEach, describe, expect, it } from "bun:test";

import { llmPlanner, plannerFromEnv } from "../../server/adapters/ai/index.server";
import { cheap, fast, waitlisted } from "../helpers/itineraries";

// A stand-in for an OpenAI-compatible endpoint (OpenRouter, OpenAI, Ollama...): the vendor's
// API is the one thing a test cannot call, so it answers what each test sets.
let reply: { status: number; body: unknown; delayMs?: number } = { status: 200, body: {} };
let seen: { url: string; auth: string | null; body: Record<string, unknown> } | null = null;
const server = Bun.serve({
  port: 0,
  async fetch(request) {
    seen = {
      url: new URL(request.url).pathname,
      auth: request.headers.get("authorization"),
      body: (await request.json()) as Record<string, unknown>,
    };
    if (reply.delayMs !== undefined) await Bun.sleep(reply.delayMs);
    return Response.json(reply.body, { status: reply.status });
  },
});
afterAll(() => server.stop(true));

const config = {
  baseUrl: `http://localhost:${server.port}/v1`,
  apiKey: "test-key",
  model: "some/model",
};
const says = (content: string) => ({ choices: [{ message: { role: "assistant", content } }] });

beforeEach(() => {
  seen = null;
  reply = { status: 200, body: {} };
});

describe("llmPlanner()", () => {
  it("asks the configured endpoint and model, and ranks as the model says", async () => {
    reply.body = says(
      JSON.stringify({
        ranking: [
          { id: cheap.id, reason: "Half the fare", explanation: "Slower, but saves 600 rupees." },
          { id: fast.id, reason: "Quickest", explanation: "Arrives first." },
          { id: waitlisted.id, reason: "Risky", explanation: "One leg may not confirm." },
        ],
      }),
    );
    const judged = await llmPlanner(config).judge([fast, cheap, waitlisted], {
      prefer: "cheapest",
    });
    expect(seen?.url).toBe("/v1/chat/completions");
    expect(seen?.auth).toBe("Bearer test-key");
    expect(seen?.body.model).toBe("some/model");
    expect(judged.rankedBy).toBe("ai");
    expect(judged.options.map((option) => option.id)).toEqual([cheap.id, fast.id, waitlisted.id]);
    expect(judged.options[0]).toMatchObject({ reason: "Half the fare" });
  });

  it("never adds an option: unknown ids are dropped, forgotten ones follow in the rules' order", async () => {
    reply.body = says(
      "```json\n" +
        JSON.stringify({
          ranking: [
            { id: "made-up", reason: "x", explanation: "y" },
            { id: cheap.id, reason: "Cheap", explanation: "Cheap." },
          ],
        }) +
        "\n```",
    );
    const judged = await llmPlanner(config).judge([fast, cheap, waitlisted], { prefer: "fastest" });
    expect(judged.options.map((option) => option.id)).toEqual([cheap.id, fast.id, waitlisted.id]);
    expect(judged.options[1]?.explanation).not.toBe("");
  });

  it("falls back to the rules on an error, unreadable content or a timeout", async () => {
    const rules = await plannerFromEnv({}).judge([fast, cheap, waitlisted], { prefer: "fastest" });
    for (const answer of [
      { status: 500, body: { error: "upstream" } },
      { status: 200, body: says("I would take the fast one.") },
      { status: 200, body: says("{}"), delayMs: 300 },
    ]) {
      reply = answer;
      const judged = await llmPlanner({ ...config, timeoutMs: 100 }).judge(
        [fast, cheap, waitlisted],
        {
          prefer: "fastest",
        },
      );
      expect(judged).toEqual(rules);
    }
  });

  it("makes no call for nothing to rank", async () => {
    const judged = await llmPlanner(config).judge([], { prefer: "fastest" });
    expect(judged.options).toEqual([]);
    expect(seen).toBeNull();
  });
});

describe("plannerFromEnv()", () => {
  it("uses the model only when base URL, key and model are all set", async () => {
    reply.body = says(
      JSON.stringify({ ranking: [{ id: fast.id, reason: "r", explanation: "e" }] }),
    );
    const env = { LLM_BASE_URL: config.baseUrl, LLM_API_KEY: "k", LLM_MODEL: "m" };
    expect((await plannerFromEnv(env).judge([fast], { prefer: "fastest" })).rankedBy).toBe("ai");
    for (const missing of ["LLM_BASE_URL", "LLM_API_KEY", "LLM_MODEL"] as const) {
      const partial = { ...env, [missing]: "" };
      expect((await plannerFromEnv(partial).judge([fast], { prefer: "fastest" })).rankedBy).toBe(
        "rules",
      );
    }
  });
});
