import { afterAll, describe, expect, it } from "bun:test";
import { rmSync } from "node:fs";
import { join } from "node:path";

import { createRouteIndex } from "../../core/src/router/scanner";
import { writeRouteMap } from "../src/route-map";
import { fixtureDir, typecheck, writeFixture } from "./helpers/typecheck";

// PRD-88 FR3: publish() is typed from the topics the sockets join, and typed() declares a
// socket's message types with no schema.

const DIR = fixtureDir("topic-types");
const OPEN = fixtureDir("topic-types-open");

afterAll(() => {
  rmSync(DIR, { recursive: true, force: true });
  rmSync(OPEN, { recursive: true, force: true });
});

describe("publish(): topics typed from sockets", () => {
  it("checks literal topics and their messages, and lets a dynamic name through", () => {
    writeFixture(DIR, {
      "routes/chat.ts": `import { defineSocket, typed } from "@fast/core";
export const socket = defineSocket({
  receive: typed<{ text: string }>(),
  send: typed<{ from: string; text: string }>(),
  upgrade: () => ({ name: "guest" }),
  open(ws) {
    ws.join("chat");
  },
  message(ws, message) {
    const name: string = ws.data.name;
    ws.broadcastAll("chat", { from: name, text: message.text });
    // @ts-expect-error the send type has no count
    ws.send({ count: 1 });
  },
});
`,
      "routes/alerts.ts": `import { defineSocket, typed } from "@fast/core";
export const socket = defineSocket({
  send: typed<{ level: number }>(),
  open(ws) {
    ws.join("chat");
    ws.join("alerts");
  },
});
`,
      "routes/deploy.ts": `import { publish } from "@fast/core";
export function POST(): boolean {
  publish("chat", { from: "system", text: "Deploy finished" });
  // A topic two sockets join takes either socket's message.
  publish("chat", { level: 2 });
  publish("alerts", { level: 1 });
  // @ts-expect-error no socket joins chta
  publish("chta", { from: "system", text: "typo" });
  // @ts-expect-error alerts carries a level
  publish("alerts", { text: "no level" });
  const id: string = "42";
  publish(\`room:\${id}\`, { anything: true });
  const name: string = "chat";
  return publish(name, 1);
}
`,
      "client/use.ts": `import { socket } from "@fast/core";
const chat = socket("/chat");
chat.send({ text: "hi" });
// @ts-expect-error text must be a string
chat.send({ text: 1 });
export const from: string | undefined = chat.last.value?.from;
`,
    });
    writeRouteMap(DIR, createRouteIndex(join(DIR, "routes")).files());
    const result = typecheck(DIR);
    expect(result.output).toBe("");
    expect(result.exitCode).toBe(0);
  }, 60_000);

  it("accepts any topic while no route map has been generated", () => {
    writeFixture(OPEN, {
      "routes/deploy.ts": `import { publish } from "@fast/core";
export function POST(): boolean {
  return publish("anything", { a: 1 });
}
`,
    });
    const result = typecheck(OPEN);
    expect(result.output).toBe("");
    expect(result.exitCode).toBe(0);
  }, 60_000);
});
