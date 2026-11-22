// PRD-160 FR4: a static page is rendered once, so the clock or a random value it reads
// is the one from that render. The resolver's child watches its tracked render for
// such reads; the build and the dev server warn once per page. The mode is unchanged.

import { _appLocation } from "../../core/src/ssr/request-reads";

export interface FrozenRead {
  /** `Date.now()`, `new Date()`, `Math.random()` or `crypto.randomUUID()`. */
  what: string;
  /** App-relative `file:line` of the call. */
  at: string;
}

const THIS_FILE = import.meta.path.split("\\").join("/");

// The first frame with a file, past this module's own: the code that made the call.
function callerAt(stack: string | undefined, root: string): string | undefined {
  for (const line of (stack ?? "").split("\n").slice(1)) {
    if (!/[\\/][^\\/]*:\d+:\d+\)?\s*$/.test(line)) continue;
    if (line.split("\\").join("/").includes(THIS_FILE)) continue;
    // Only the direct caller counts: Fast or a package calling the clock for itself is not the page.
    return _appLocation(`Error\n${line}`, root);
  }
  return undefined;
}

/**
 * Patches the clock and the random sources until `stop()`, recording each app call
 * site once. Only for the resolver's child, which renders one page at a time.
 */
export function watchFrozenValues(root: string): { reads(): FrozenRead[]; stop(): void } {
  const seen = new Map<string, FrozenRead>();
  const note = (what: string): void => {
    const at = callerAt(new Error().stack, root);
    if (at === undefined) return;
    const key = `${what}@${at}`;
    if (!seen.has(key)) seen.set(key, { what, at });
  };

  const RealDate = Date;
  const realNow = RealDate.now;
  const realRandom = Math.random;
  const cryptoObject = globalThis.crypto as Crypto | undefined;
  const ownUuid = cryptoObject !== undefined && Object.hasOwn(cryptoObject, "randomUUID");
  const realUuid = cryptoObject?.randomUUID;

  function now(): number {
    note("Date.now()");
    return realNow.call(RealDate);
  }
  const WatchedDate: DateConstructor = new Proxy(RealDate, {
    construct(target, args, newTarget): object {
      if (args.length === 0) note("new Date()");
      return Reflect.construct(target, args, newTarget === WatchedDate ? target : newTarget);
    },
    get(target, key, receiver) {
      if (key === "now") return now;
      return Reflect.get(target, key, receiver);
    },
  });
  function random(): number {
    note("Math.random()");
    return realRandom();
  }
  function randomUUID(): `${string}-${string}-${string}-${string}-${string}` {
    note("crypto.randomUUID()");
    return (realUuid as () => `${string}-${string}-${string}-${string}-${string}`).call(
      cryptoObject,
    );
  }

  globalThis.Date = WatchedDate;
  Math.random = random;
  if (cryptoObject !== undefined && realUuid !== undefined) {
    Object.defineProperty(cryptoObject, "randomUUID", {
      value: randomUUID,
      configurable: true,
      writable: true,
    });
  }

  return {
    reads: () => [...seen.values()],
    stop() {
      globalThis.Date = RealDate;
      Math.random = realRandom;
      if (cryptoObject === undefined || realUuid === undefined) return;
      if (ownUuid) {
        Object.defineProperty(cryptoObject, "randomUUID", {
          value: realUuid,
          configurable: true,
          writable: true,
        });
      } else {
        Reflect.deleteProperty(cryptoObject, "randomUUID");
      }
    },
  };
}

/** The warning `fast build` and `fast dev` print for a static page that read any. */
export function frozenWarning(route: string, reads: readonly FrozenRead[]): string {
  const list = reads.map((read) => `${read.what} (${read.at})`).join(", ");
  return `${route} is static: ${list} frozen at build. Declare renderMode = "ssr" for a per-request value.`;
}
