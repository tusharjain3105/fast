// A file watcher is not armed when fs.watch returns: on macOS the FSEvents stream
// starts a moment later, and under load much later, so a file written in between is
// never reported. `fast dev` waits for each watcher to report a probe file of its
// own before it prints "Server active", which Studio and the tests read as ready.

import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";

const PROBE_PREFIX = ".fast-watch-probe-";

/** A probe's file, whichever watcher sees it: never a source change. */
export function isWatchProbe(filename: string): boolean {
  return basename(filename.split("\\").join("/")).startsWith(PROBE_PREFIX);
}

export interface WatchProbe {
  /** Called with every filename the watcher reports; true when it was this probe's. */
  claim(filename: string): boolean;
  /** Writes the probe until the watcher reports it or `limitMs` passes; true once seen. */
  armed(limitMs?: number): Promise<boolean>;
  /** Deletes the probe file now: an exit during armed() skips its finally. */
  remove(): void;
}

/** A probe for a watcher over `dir`; `label` keeps two watchers' probes apart. */
export function createWatchProbe(dir: string, label: string): WatchProbe {
  const name = `${PROBE_PREFIX}${process.pid}-${label}`;
  const file = join(dir, name);
  let seen = false;
  let wake: (() => void) | null = null;

  function claim(filename: string): boolean {
    if (basename(filename.split("\\").join("/")) !== name) return false;
    seen = true;
    wake?.();
    return true;
  }

  async function armed(limitMs = 5_000): Promise<boolean> {
    const deadline = Date.now() + limitMs;
    try {
      mkdirSync(dir, { recursive: true });
      // Rewritten until seen: a write before the stream starts is lost, not queued.
      while (!seen && Date.now() < deadline) {
        writeFileSync(file, String(Date.now()));
        let timer: ReturnType<typeof setTimeout> | undefined;
        await new Promise<void>((resolve) => {
          wake = resolve;
          timer = setTimeout(resolve, 100);
        });
        clearTimeout(timer);
        wake = null;
      }
    } catch {
      // A directory that cannot be written to cannot be probed: carry on unconfirmed.
    } finally {
      remove();
    }
    return seen;
  }

  function remove(): void {
    rmSync(file, { force: true });
  }

  return { claim, armed, remove };
}
