import { sse } from "@fast/core/server";

import { devToolsEnabled } from "../../../../server/dev";
import { parseDay } from "../../../../server/domain/dates";
import { defaultRunDate, simulate } from "../../../../server/domain/running";
import { trainByNumber } from "../../../../server/repo/trains.server";

const STREAM_MAX_MS = 30 * 60_000;

// The running-status stream: one status now, then one every 30 seconds (`every`, 5 to 60, and
// down to 1 with dev tools on). `at` replays the simulation from a chosen moment, which is
// harmless: it is a simulation. Streams end after 30 minutes; the page reconnects.
export const GET = sse(async (emit, { request, close }) => {
  const url = new URL(request.url);
  const train = trainByNumber(url.pathname.split("/").at(-1) ?? "");
  if (train === null) {
    emit("missing", { message: "No such train" });
    close();
    return () => {};
  }
  const atParam = Number(url.searchParams.get("at"));
  const at = Number.isFinite(atParam) && atParam > 0 ? atParam : 0;
  const opened = Date.now();
  const now = (): number => (at > 0 ? at + (Date.now() - opened) : Date.now());
  const asked = url.searchParams.get("date");
  const input = { train: train.number, type: train.type, stops: train.stops };
  const date =
    asked !== null && parseDay(asked) !== null ? asked : defaultRunDate({ ...input, now: now() });
  const floor = devToolsEnabled() ? 1 : 5;
  const every = Math.min(60, Math.max(floor, Number(url.searchParams.get("every")) || 30)) * 1000;

  const send = (): void => {
    const status = simulate({ ...input, date, now: now() });
    emit("status", status, { id: String(status.asOf) });
  };
  send();
  if (url.searchParams.get("once") === "1") {
    close();
    return () => {};
  }
  const timer = setInterval(send, every);
  const limit = setTimeout(close, STREAM_MAX_MS);
  return () => {
    clearInterval(timer);
    clearTimeout(limit);
  };
});
