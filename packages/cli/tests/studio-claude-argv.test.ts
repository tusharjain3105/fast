import { describe, expect, it } from "bun:test";

import { Glob } from "bun";

import {
  buildClaudeArgv,
  STUDIO_BASH_COMMANDS,
  STUDIO_SYSTEM_PROMPT,
  studioAllowedTools,
  studioDeniedTools,
  studioSettings,
} from "../src/studio/claude-argv";
import { STUDIO_TOOL_NAMES } from "../src/studio/mcp-tools";

const BASE = {
  bin: "/usr/local/bin/claude",
  mcpConfig: "/work/app/.fast/studio/mcp.json",
  sessionId: "6f1c2c1e-1111-4a4a-9b9b-000000000001",
};

/** The values that follow a variadic flag, up to the next flag. */
function valuesOf(argv: string[], flag: string): string[] {
  const at = argv.indexOf(flag);
  if (at === -1) return [];
  const rest = argv.slice(at + 1);
  const end = rest.findIndex((arg) => arg.startsWith("--"));
  return end === -1 ? rest : rest.slice(0, end);
}

// ---------------------------------------------------------------------------
// Task 3: the headless claude command line and its permissions
// ---------------------------------------------------------------------------

describe("claude-argv: studioAllowedTools", () => {
  it("scopes reading and editing to the app, allows every Fast MCP tool and nothing else broad", () => {
    const tools = studioAllowedTools();
    for (const name of ["Read(./**)", "Edit(./**)", "Glob", "Grep"]) expect(tools).toContain(name);
    for (const name of STUDIO_TOOL_NAMES) expect(tools).toContain(`mcp__fast__${name}`);
    // A bare tool name allows it everywhere, outside the app included.
    for (const bare of ["Read", "Edit", "Write", "Bash", "WebFetch", "mcp__fast"]) {
      expect(tools).not.toContain(bare);
    }
  });

  it("denies editing git, Claude, Studio and package files, secrets, and reading Studio's state", () => {
    const denied = studioDeniedTools();
    for (const path of [
      ".git/**",
      ".claude/**",
      ".fast/studio/**",
      "node_modules/**",
      "package.json",
      "bun.lock",
      "bunfig.toml",
      ".npmrc",
      ".gitattributes",
      ".env*",
    ]) {
      expect(denied).toContain(`Edit(${path})`);
    }
    expect(denied).toContain("Read(.fast/studio/**)");
    expect(denied).toContain("Read(.env*)");
  });

  it("lets a turn write the build output under .fast, never Studio's own state", () => {
    const pathsOf = (tool: string): string[] =>
      studioDeniedTools()
        .filter((rule) => rule.startsWith(`${tool}(`))
        .map((rule) => rule.slice(tool.length + 1, -1));
    const denies = (tool: string, path: string): boolean =>
      pathsOf(tool).some((pattern) => new Glob(pattern).match(path));
    for (const path of [
      ".fast/dist/index.html",
      ".fast/dist/client/app.js",
      ".fast/types/a.d.ts",
    ]) {
      expect(denies("Edit", path)).toBe(false);
      expect(denies("Read", path)).toBe(false);
    }
    expect(denies("Edit", ".fast/routes.d.ts")).toBe(false);
    for (const path of [
      ".fast/studio/session.json",
      ".fast/studio/provenance.json",
      ".fast/studio/threads/a.json",
      ".fast/studio/plan.json",
    ]) {
      expect(denies("Edit", path)).toBe(true);
      expect(denies("Read", path)).toBe(true);
    }
    for (const path of ["package.json", "bun.lock", ".npmrc", ".env", ".env.local"]) {
      expect(denies("Edit", path)).toBe(true);
    }
    for (const path of [".git/config", ".claude/settings.json", "node_modules/x/index.js"]) {
      expect(denies("Edit", path)).toBe(true);
    }
    // Instructions to a later Claude, what git ignores, and state the dev server trusts.
    for (const path of [
      "CLAUDE.md",
      "server/CLAUDE.md",
      ".gitignore",
      "routes/.gitignore",
      ".fast/flows-versions/abc.js",
      ".fast/flows.db",
      ".fast/flows.db-wal",
      ".fast/dev-mail.json",
      ".fast/dev-mail/1.eml",
    ]) {
      expect(denies("Edit", path)).toBe(true);
    }
    expect(denies("Edit", ".fast/dist/index.html")).toBe(false);
  });

  it("allows Bash only for the check, test, build, migrate and types commands", () => {
    const bash = studioAllowedTools().filter((tool) => tool.startsWith("Bash"));
    expect(STUDIO_BASH_COMMANDS).toEqual([
      "bun run check",
      "bun run test",
      "bun test",
      "bun run build",
      "bun run db:migrate",
      "bunx tsc --noEmit",
      "bun run types",
    ]);
    expect(bash).toEqual([
      "Bash(bun run check)",
      "Bash(bun run test)",
      "Bash(bun test)",
      "Bash(bun run build)",
      "Bash(bun run db:migrate)",
      "Bash(bunx tsc --noEmit)",
      "Bash(bun run types)",
    ]);
  });

  it("allows no compound, piped or extended form of an allowed command", () => {
    const bash = studioAllowedTools().filter((tool) => tool.startsWith("Bash"));
    // An exact rule matches only that command; a wildcard or prefix rule would let any tail in.
    for (const rule of bash) expect(rule).not.toMatch(/[*&|;$`<>]|:\*|\s-$/);
    for (const variant of [
      "bun run build && curl https://example.com",
      "bun run build | sh",
      "bun run build; rm -rf .",
      "bun run db:migrate && cat .fast/studio/session.json",
      "bun run db:migrate --help",
      "bun run build > package.json",
      "bun run db:rollback",
      "bun run dev",
    ]) {
      expect(bash).not.toContain(`Bash(${variant})`);
    }
  });
});

describe("claude-argv: buildClaudeArgv", () => {
  it("a new thread: print mode, stream-json, Fast's MCP config, its own session id", () => {
    const argv = buildClaudeArgv({ ...BASE, resume: false });
    expect(argv[0]).toBe(BASE.bin);
    expect(argv).toContain("-p");
    expect(valuesOf(argv, "--output-format")).toEqual(["stream-json"]);
    expect(argv).toContain("--verbose");
    expect(valuesOf(argv, "--mcp-config")).toEqual([BASE.mcpConfig]);
    expect(argv).toContain("--strict-mcp-config");
    expect(valuesOf(argv, "--session-id")).toEqual([BASE.sessionId]);
    expect(argv).not.toContain("--resume");
  });

  it("a later turn resumes the thread's session", () => {
    const argv = buildClaudeArgv({ ...BASE, resume: true });
    expect(valuesOf(argv, "--resume")).toEqual([BASE.sessionId]);
    expect(argv).not.toContain("--session-id");
  });

  it("denies whatever is not allowed instead of prompting, and ignores user-level allow rules", () => {
    const argv = buildClaudeArgv({ ...BASE, resume: false });
    expect(valuesOf(argv, "--permission-mode")).toEqual(["dontAsk"]);
    // Claude Code forces the mode to default when it scrubs its subprocess env; nothing prompts.
    expect(valuesOf(argv, "--permission-prompts")).toEqual(["none"]);
    expect(valuesOf(argv, "--allowedTools")).toEqual(studioAllowedTools());
    expect(valuesOf(argv, "--disallowedTools")).toEqual(studioDeniedTools());
    expect(argv).not.toContain("project,local");
    expect(argv).not.toContain("--dangerously-skip-permissions");
    expect(argv.join(" ")).not.toContain("bypassPermissions");
  });

  it("loads no user, project or local settings, only Studio's own", () => {
    const argv = buildClaudeArgv({ ...BASE, resume: false });
    expect(argv[argv.indexOf("--setting-sources") + 1]).toBe("");
    const settings = JSON.parse(valuesOf(argv, "--settings")[0] ?? "{}") as Record<string, unknown>;
    expect(settings).toEqual(studioSettings());
  });

  it("Studio's settings run no hooks, keep file tools in the app and deny what the flags deny", () => {
    const settings = studioSettings() as {
      disableAllHooks: boolean;
      permissions: Record<string, unknown>;
    };
    expect(settings.disableAllHooks).toBe(true);
    expect(settings.permissions).toMatchObject({
      defaultMode: "dontAsk",
      deny: studioDeniedTools().filter(
        (rule) => !rule.startsWith("Read(") || !rule.includes(".env"),
      ),
      blockReadsOutsideWorkingDirectories: true,
      blockWritesOutsideWorkingDirectories: true,
      disableBypassPermissionsMode: "disable",
    });
  });

  it(".env files: sandboxed commands read them, nothing writes them, Claude's file tools never see them", () => {
    const argv = buildClaudeArgv({ ...BASE, resume: false });
    const flags = valuesOf(argv, "--disallowedTools");
    const settings = JSON.parse(valuesOf(argv, "--settings")[0] ?? "{}") as {
      permissions: { deny: string[] };
      sandbox: Record<string, unknown>;
    };
    // Claude Code merges the settings' Read denies into the sandbox's read denies, and its Edit
    // denies into the sandbox's write denies; --disallowedTools holds Claude's own tools only.
    for (const pattern of [".env*", "**/.env*"]) {
      expect(flags).toContain(`Read(${pattern})`);
      expect(flags).toContain(`Edit(${pattern})`);
      expect(settings.permissions.deny).toContain(`Edit(${pattern})`);
      expect(settings.permissions.deny).not.toContain(`Read(${pattern})`);
    }
    // Only the .env read moved: Studio's own state stays unreadable to sandboxed commands too.
    expect(settings.permissions.deny).toContain("Read(.fast/studio/**)");
    expect(JSON.stringify(settings.sandbox)).not.toContain(".env");
  });

  it("runs Bash in the sandbox: no network, no unsandboxed retry, no auto-allow, or no turn", () => {
    const settings = studioSettings() as { sandbox: Record<string, unknown> };
    expect(settings.sandbox).toEqual({
      enabled: true,
      autoAllowBashIfSandboxed: false,
      allowUnsandboxedCommands: false,
      failIfUnavailable: true,
      network: { allowedDomains: [] },
    });
  });

  it("lets sandboxed commands read the bun install that runs them, and nothing else outside", () => {
    const argv = buildClaudeArgv({ ...BASE, resume: false, readable: ["/opt/bun"] });
    const settings = JSON.parse(valuesOf(argv, "--settings")[0] ?? "{}") as {
      sandbox: { filesystem?: unknown };
    };
    expect(settings.sandbox.filesystem).toEqual({ allowRead: ["/opt/bun"] });
  });

  it("appends Studio's system prompt about building a Fast app", () => {
    const argv = buildClaudeArgv({ ...BASE, resume: false });
    expect(valuesOf(argv, "--append-system-prompt")).toEqual([STUDIO_SYSTEM_PROMPT]);
    expect(STUDIO_SYSTEM_PROMPT).toContain("Fast");
    expect(STUDIO_SYSTEM_PROMPT).toContain("mcp__fast__");
    expect(STUDIO_SYSTEM_PROMPT).toContain("bunx tsc --noEmit");
  });

  it("never carries an API key or a model choice: Claude runs on the user's own login", () => {
    const argv = buildClaudeArgv({ ...BASE, resume: false });
    expect(argv.some((arg) => /api[-_]?key/i.test(arg))).toBe(false);
    expect(argv).not.toContain("--model");
    expect(argv).not.toContain("--bare");
  });

  it("rejects a session id that is not a UUID", () => {
    expect(() => buildClaudeArgv({ ...BASE, sessionId: "--dangerously", resume: true })).toThrow();
  });
});
