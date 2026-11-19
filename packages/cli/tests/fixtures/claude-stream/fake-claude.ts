// A stand-in for the `claude` CLI in tests: answers --version and auth status, and for -p
// replays a recorded stream-json turn with this run's session id and working directory.
// Never calls a model.
//
//   FAKE_CLAUDE_STATE=logged-out   auth status reports logged out
//   FAKE_CLAUDE_LOG=<file>         appends { argv, stdin, env } per run
//   FAKE_CLAUDE_FIXTURE=<file>     the recording to replay (default turn.jsonl beside this file)
//   FAKE_CLAUDE_WRITE=<rel path>   writes that file in the working directory, as an Edit would
//   FAKE_CLAUDE_DELAY_MS=<n>       pause between lines (default 20)
//   FAKE_CLAUDE_HANG=1             never finishes, for Stop
//   FAKE_CLAUDE_CHILD=<file>       starts a long-running child (as a Bash call would) and writes
//                                  its pid there
//   FAKE_CLAUDE_EXECUTE=1          a build turn: each Write in the recording is written, and each
//                                  Fast tool call goes to the running Studio's /mcp (with the
//                                  session file's token), its answer replayed as the tool result
//
// With --json-schema it is a planning turn: it prints one --output-format json result.
//   FAKE_CLAUDE_PLAN=<file>        the result for a first turn (default ../claude-plan/collectibles.json)
//   FAKE_CLAUDE_PLAN_UPDATE=<file> the result for a later turn (default collectibles-update.json)
//   FAKE_CLAUDE_PLAN_REDESCRIBE=<file> the result for Project settings' re-describe turn
//                                  (default todos-redescribe.json)
//   FAKE_CLAUDE_PLAN_FAIL=1        prints nothing, says why on stderr, exits 1
//   FAKE_CLAUDE_HANG=1             never finishes

import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

const args = process.argv.slice(2);

if (args[0] === "--version") {
  console.log("9.9.9 (Claude Code)");
  process.exit(0);
}
if (args[0] === "auth" && args[1] === "status") {
  const loggedIn = process.env.FAKE_CLAUDE_STATE !== "logged-out";
  console.log(JSON.stringify({ loggedIn, authMethod: loggedIn ? "claude.ai" : "none" }));
  process.exit(loggedIn ? 0 : 1);
}

const stdin = await new Response(Bun.stdin.stream()).text();
if (process.env.FAKE_CLAUDE_LOG !== undefined) {
  const env = { ...process.env };
  appendFileSync(process.env.FAKE_CLAUDE_LOG, `${JSON.stringify({ argv: args, stdin, env })}\n`);
}
if (args.includes("--json-schema")) {
  await Bun.sleep(Number(process.env.FAKE_CLAUDE_DELAY_MS ?? "20"));
  if (process.env.FAKE_CLAUDE_HANG === "1") await new Promise(() => {});
  if (process.env.FAKE_CLAUDE_PLAN_FAIL === "1") {
    console.error("fake claude: no plan today");
    process.exit(1);
  }
  const plans = join(import.meta.dir, "..", "claude-plan");
  const later = stdin.includes("This is a later planning turn.");
  const redescribe = stdin.includes("This is a re-describe planning turn.");
  const file = redescribe
    ? (process.env.FAKE_CLAUDE_PLAN_REDESCRIBE ?? join(plans, "todos-redescribe.json"))
    : later
      ? (process.env.FAKE_CLAUDE_PLAN_UPDATE ?? join(plans, "collectibles-update.json"))
      : (process.env.FAKE_CLAUDE_PLAN ?? join(plans, "collectibles.json"));
  process.stdout.write(readFileSync(file, "utf8"));
  process.exit(0);
}

const at = (flag: string): string | undefined => {
  const index = args.indexOf(flag);
  return index === -1 ? undefined : args[index + 1];
};
const session = at("--session-id") ?? at("--resume") ?? "00000000-0000-4000-8000-000000000000";
const fixture = process.env.FAKE_CLAUDE_FIXTURE ?? join(import.meta.dir, "turn.jsonl");
const delay = Number(process.env.FAKE_CLAUDE_DELAY_MS ?? "20");
const lines = readFileSync(fixture, "utf8")
  .split("\n")
  .filter((line) => line.trim() !== "")
  .map((line) =>
    line
      .replaceAll("6f1c2c1e-1111-4a4a-9b9b-000000000001", session)
      .replaceAll("/work/app", process.cwd()),
  );

if (process.env.FAKE_CLAUDE_CHILD !== undefined) {
  const child = Bun.spawn(["sleep", "300"], { stdout: "ignore", stderr: "ignore" });
  writeFileSync(process.env.FAKE_CLAUDE_CHILD, String(child.pid));
}

const execute = process.env.FAKE_CLAUDE_EXECUTE === "1";
const answers = new Map<string, { text: string; error: boolean }>();

type Block = { type?: string; id?: string; name?: string; input?: Record<string, unknown> };

/** Does what a recorded call did: a Write lands on disk, a Fast tool runs in Studio. */
async function perform(block: Block): Promise<void> {
  const input = block.input ?? {};
  if (block.name === "Write" && typeof input.file_path === "string") {
    const path = input.file_path;
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, String(input.content ?? ""));
    return;
  }
  if (block.id === undefined || !block.name?.startsWith("mcp__fast__")) return;
  const session = JSON.parse(
    // The session sits beside the MCP config Studio passed, in its state folder.
    readFileSync(join(dirname(at("--mcp-config") ?? ""), "session.json"), "utf8"),
  ) as {
    port: number;
    token: string;
  };
  const res = await fetch(`http://127.0.0.1:${session.port}/mcp`, {
    method: "POST",
    headers: { authorization: `Bearer ${session.token}`, "content-type": "application/json" },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name: block.name.slice("mcp__fast__".length), arguments: input },
    }),
  });
  const reply = (await res.json()) as {
    result?: { content?: { text?: string }[]; isError?: boolean };
  };
  answers.set(block.id, {
    text: reply.result?.content?.map((c) => c.text ?? "").join("\n") ?? JSON.stringify(reply),
    error: reply.result?.isError === true,
  });
}

/** A recorded tool result, with the answer the Fast tool gave this run. */
function replayed(line: string): string {
  const event = JSON.parse(line) as {
    type?: string;
    message?: { content?: ({ tool_use_id?: string } & Record<string, unknown>)[] };
  };
  if (event.type !== "user" || !Array.isArray(event.message?.content)) return line;
  for (const part of event.message.content) {
    const answer = part.tool_use_id === undefined ? undefined : answers.get(part.tool_use_id);
    if (answer === undefined) continue;
    part.content = [{ type: "text", text: answer.text }];
    part.is_error = answer.error;
  }
  return JSON.stringify(event);
}

const write = process.env.FAKE_CLAUDE_WRITE;
for (const [index, raw] of lines.entries()) {
  let line = raw;
  if (execute) {
    const event = JSON.parse(raw) as { type?: string; message?: { content?: Block[] } };
    if (event.type === "assistant") {
      for (const block of event.message?.content ?? []) {
        if (block.type === "tool_use") await perform(block);
      }
    }
    line = replayed(raw);
  }
  console.log(line);
  // Halfway through, the "Edit" lands on disk, so Studio sees a changed file afterwards.
  if (write !== undefined && index === Math.floor(lines.length / 2)) {
    mkdirSync(dirname(join(process.cwd(), write)), { recursive: true });
    writeFileSync(
      join(process.cwd(), write),
      "export default function Hello() { return <p>hi</p>; }\n",
    );
  }
  if (process.env.FAKE_CLAUDE_HANG === "1" && index === 2) await new Promise(() => {});
  await Bun.sleep(delay);
}
