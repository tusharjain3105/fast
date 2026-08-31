import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { scanWebSockets } from "../../src/router/scanner";

let dir = "";
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "fast-ws-"));
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

function touch(rel: string): void {
  const full = join(dir, rel);
  mkdirSync(join(full, ".."), { recursive: true });
  writeFileSync(full, "export default {};");
}

// scanRouteHandlers documents its own rule as "the `route` filename itself
// contributes no segment", so pages/users/route.ts serves /users. scanWebSockets
// took the opposite approach: it hardcoded a "/ws" prefix and then appended the
// directory as well, so the demo endpoint at pages/ws/ws.ts served the doubled
// path /ws/ws, and pages/chat/ws.ts would serve /ws/chat rather than /chat.
describe("scanWebSockets: path mapping matches the route.ts convention", () => {
  it("does not double the segment when the directory is named ws", () => {
    touch("ws/ws.ts");
    expect(scanWebSockets(dir).map((r) => r.path)).toEqual(["/ws"]);
  });

  it("uses the directory name, not a hardcoded prefix", () => {
    touch("chat/ws.ts");
    expect(scanWebSockets(dir).map((r) => r.path)).toEqual(["/chat"]);
  });

  it("handles nesting", () => {
    touch("rooms/lobby/ws.ts");
    expect(scanWebSockets(dir).map((r) => r.path)).toEqual(["/rooms/lobby"]);
  });

  it("maps a dynamic segment the same way pages do", () => {
    touch("rooms/[id]/ws.ts");
    expect(scanWebSockets(dir).map((r) => r.path)).toEqual(["/rooms/:id"]);
  });
});
