// `fast dev|build|start <path>` always runs from the app's own directory.
//
// Bun applies a file's tsconfig only when the file sits under the directory the
// process started in, and that is decided at startup: process.chdir() later does
// not change it. Run from anywhere else, every page compiled with React's JSX
// runtime and failed with "Cannot find package 'react'". So when the working
// directory is not the app, the CLI starts itself again inside it.

import { resolve } from "node:path";

export const RERUN_ENV = "FAST_RERUN_IN_APP";

const APP_COMMANDS = new Set(["dev", "build", "start"]);

// Flags whose value is the next argument, so it is never mistaken for the path.
const VALUED_FLAGS = new Set(["--port", "-p"]);

export interface RerunInput {
  args: string[];
  positionals: string[];
  cwd: string;
  env: Record<string, string | undefined>;
}

/** The re-run to make, or null to carry on in this process. */
export function rerunInApp(input: RerunInput): { cwd: string; args: string[] } | null {
  const [command, path] = input.positionals;
  if (command === undefined || !APP_COMMANDS.has(command)) return null;
  if (path === undefined || input.env[RERUN_ENV] === "1") return null;
  const app = resolve(input.cwd, path);
  if (app === resolve(input.cwd)) return null;

  // Replace the path argument, the first bare argument after the command that is
  // not a flag's value.
  const args = input.args.slice();
  let seenCommand = false;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i] as string;
    if (arg.startsWith("-")) {
      if (VALUED_FLAGS.has(arg)) i++;
      continue;
    }
    if (!seenCommand) {
      seenCommand = true;
      continue;
    }
    args[i] = app;
    break;
  }
  return { cwd: app, args };
}
