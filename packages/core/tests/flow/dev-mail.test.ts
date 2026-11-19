import { Database } from "bun:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "bun:test";

import {
  _setFlowEngine,
  createFlowRunner,
  createSqliteFlowStore,
  devMail,
  type DevMailRecord,
  flow,
  type FlowStore,
} from "../../src/flow";
import { _setDevMailSink } from "../../src/flow/dev-mail";
import { _resetFlowRegistry } from "../../src/flow/registry";

// PRD-151 task 4 (E3): devMail.send() stores the message under `fast dev`, which installs
// a sink, and throws anywhere else, so it never swallows production mail.

let saved: DevMailRecord[];

beforeEach(() => {
  _resetFlowRegistry();
  saved = [];
});

afterEach(() => {
  _setDevMailSink(null);
  _setFlowEngine(null);
});

describe("devMail.send(): outside fast dev", () => {
  it("throws, naming fast dev and what to use instead", async () => {
    const failure = await devMail
      .send({ to: "ada@example.com", subject: "Hi", text: "hello" })
      .then(
        () => null,
        (error: unknown) => error as Error,
      );
    expect(failure).toBeInstanceOf(Error);
    expect(failure?.message).toContain("fast dev");
    expect(failure?.message).toContain("provider");
    expect(saved).toEqual([]);
  });
});

describe("devMail.send(): under fast dev", () => {
  beforeEach(() => _setDevMailSink({ save: (record) => saved.push(record) }));

  it("stores the message with an id and the time, outside any run", async () => {
    const result = await devMail.send({
      to: ["ada@example.com", "grace@example.com"],
      subject: "Welcome",
      html: "<p>Hi</p>",
    });
    expect(result.id).toMatch(/^mail_/);
    expect(saved).toHaveLength(1);
    expect(saved[0]).toMatchObject({
      id: result.id,
      to: ["ada@example.com", "grace@example.com"],
      subject: "Welcome",
      text: null,
      html: "<p>Hi</p>",
      runId: null,
      flow: null,
      effect: null,
    });
    expect(typeof saved[0]?.at).toBe("number");
  });

  it("sent from an effect: the record names the run, flow and effect", async () => {
    const store: FlowStore = createSqliteFlowStore(new Database(":memory:"));
    const login = flow("login", {
      per: ({ email }: { email: string }) => email,
      initial: "code",
      effects: {
        sendCode: async ({ email }: { email: string }) => {
          await devMail.send({ to: email, subject: "Your code", text: "123456" });
        },
      },
      states: {
        code: { enter: ({ data, effect }) => effect("sendCode", { email: String(data.email) }) },
      },
    });
    const runner = createFlowRunner({ store });
    _setFlowEngine(runner.engine);
    const run = await login.start({ email: "ada@example.com" });
    await runner.tick();
    await runner.settle();
    expect(saved).toMatchObject([
      {
        to: ["ada@example.com"],
        subject: "Your code",
        text: "123456",
        runId: run.id,
        flow: "login",
        effect: "sendCode",
      },
    ]);
  });

  it("refuses a message without a recipient, a subject or a body", async () => {
    const bad = [
      { to: "", subject: "x", text: "y" },
      { to: [], subject: "x", text: "y" },
      { to: "a@x", subject: "", text: "y" },
      { to: "a@x", subject: "x" },
    ];
    for (const message of bad) {
      await expect(devMail.send(message as never)).rejects.toThrow("devMail.send()");
    }
    expect(saved).toEqual([]);
  });
});
