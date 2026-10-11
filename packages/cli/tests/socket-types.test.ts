import { afterAll, describe, expect, it } from "bun:test";
import { rmSync } from "node:fs";
import { join } from "node:path";

import { createRouteIndex } from "../../core/src/router/scanner";
import { writeRouteMap } from "../src/route-map";
import { fixtureDir, typecheck, writeFixture } from "./helpers/typecheck";

const DIR = fixtureDir("socket-types");

afterAll(() => rmSync(DIR, { recursive: true, force: true }));

describe("socket types - schemas, ws.data and the browser client", () => {
  it("types messages both ways from the route map and rejects paths without a socket", () => {
    writeFixture(DIR, {
      "routes/chat.ts": `import { defineSocket, error, type StandardSchemaV1 } from "@fast/core";
const incoming: StandardSchemaV1<{ text: string }> = {
  "~standard": { version: 1, vendor: "fixture", validate: (value) => ({ value: value as { text: string } }) },
};
const outgoing: StandardSchemaV1<{ from: string; text: string }> = {
  "~standard": { version: 1, vendor: "fixture", validate: (value) => ({ value: value as { from: string; text: string } }) },
};
export const socket = defineSocket({
  receive: incoming,
  send: outgoing,
  upgrade({ request }) {
    if (request.headers.get("cookie") === null) throw error(401);
    return { name: "guest" };
  },
  message(ws, msg) {
    const text: string = msg.text;
    const name: string = ws.data.name;
    ws.broadcastAll("lobby", { from: name, text });
    // @ts-expect-error the send schema has no count field
    ws.send({ count: 1 });
  },
});
`,
      "routes/plain.ts": `export function GET(): number {
  return 1;
}
`,
      "client/use.ts": `import { socket } from "@fast/core";
const chat = socket("/chat");
chat.send({ text: "hi" });
// @ts-expect-error text must be a string
chat.send({ text: 1 });
export const from: string | undefined = chat.last.value?.from;
// @ts-expect-error "/nowhere" is not in the route map
socket("/nowhere");
// @ts-expect-error "/plain" has no socket export
socket("/plain");
`,
    });
    writeRouteMap(DIR, createRouteIndex(join(DIR, "routes")).files());
    const result = typecheck(DIR);
    expect(result.output).toBe("");
    expect(result.exitCode).toBe(0);
  }, 60_000);
});
