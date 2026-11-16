// `fast studio` run as a real process against a directory, for tests that check what the
// supervisor binds, prints, refuses and supervises.

import { CLI } from "./app-server";

export interface RunningStudio {
  /** http://127.0.0.1:<port> */
  origin: string;
  port: number;
  token: string;
  /** The URL printed for the browser, token included. */
  url: string;
  output(): string;
  /** fetch() against the origin with a Host header and the bearer token unless overridden. */
  get(path: string, init?: RequestInit): Promise<Response>;
  status(): Promise<StudioStatusBody>;
  /** Polls /api/status until `until` holds or the deadline passes. */
  waitFor(
    until: (status: StudioStatusBody) => boolean,
    timeoutMs?: number,
  ): Promise<StudioStatusBody>;
  stop(): Promise<void>;
  exited: Promise<number>;
}

export interface StudioStatusBody {
  app: { state: "no-app" | "no-routes" | "ready"; routeFiles: number; name: string | null };
  devServer: {
    state: string;
    pid: number | null;
    url: string | null;
    restarts: number;
    cli?: { source: "app" | "studio"; version: string | null } | null;
    sandbox?: { state: string; reason: string | null } | null;
  };
}

export async function startStudio(
  dir: string,
  args: string[] = [],
  env: Record<string, string> = {},
): Promise<RunningStudio> {
  const proc = Bun.spawn(["bun", CLI, "studio", dir, "--port", "0", ...args], {
    cwd: dir,
    stdout: "pipe",
    stderr: "pipe",
    // FAST_NO_OPEN: a test never opens a browser, whatever a later change does to the default.
    env: { ...process.env, FORCE_COLOR: "0", FAST_NO_OPEN: "1", ...env },
  });
  let out = "";
  const decoder = new TextDecoder();
  const reading = [proc.stdout, proc.stderr].map(async (stream) => {
    for await (const chunk of stream as ReadableStream<Uint8Array>) out += decoder.decode(chunk);
  });
  const deadline = Date.now() + 20_000;
  let match: RegExpExecArray | null = null;
  while (match === null && Date.now() < deadline) {
    match = /(http:\/\/127\.0\.0\.1:(\d+))\/\?token=([A-Za-z0-9_-]+)/.exec(out);
    if (match === null) await Bun.sleep(25);
  }
  const stop = async (): Promise<void> => {
    proc.kill("SIGTERM");
    await proc.exited;
    await Promise.all(reading);
  };
  if (match === null) {
    await stop();
    throw new Error(`fast studio did not come up:\n${out}`);
  }
  const origin = match[1] as string;
  const port = Number(match[2]);
  const token = match[3] as string;
  const get = (path: string, init: RequestInit = {}): Promise<Response> =>
    fetch(`${origin}${path}`, {
      redirect: "manual",
      ...init,
      headers: { authorization: `Bearer ${token}`, ...(init.headers as Record<string, string>) },
    });
  const status = async (): Promise<StudioStatusBody> =>
    (await (await get("/api/status")).json()) as StudioStatusBody;
  const waitFor = async (
    until: (status: StudioStatusBody) => boolean,
    timeoutMs = 20_000,
  ): Promise<StudioStatusBody> => {
    const end = Date.now() + timeoutMs;
    let last = await status();
    while (!until(last)) {
      if (Date.now() > end) {
        throw new Error(`timed out; last status ${JSON.stringify(last)}\n${out}`);
      }
      await Bun.sleep(100);
      last = await status();
    }
    return last;
  };
  return {
    origin,
    port,
    token,
    url: match[0],
    output: () => out,
    get,
    status,
    waitFor,
    stop,
    exited: proc.exited,
  };
}
