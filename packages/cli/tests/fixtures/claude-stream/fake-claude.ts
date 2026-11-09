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
//
// With --json-schema it is a planning turn: it prints one --output-format json result.
//   FAKE_CLAUDE_PLAN=<file>        the result for a first turn (default ../claude-plan/collectibles.json)
//   FAKE_CLAUDE_PLAN_UPDATE=<file> the result for a later turn (default collectibles-update.json)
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
  const file = later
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

const write = process.env.FAKE_CLAUDE_WRITE;
for (const [index, line] of lines.entries()) {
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
