import { sse } from "@fast/core/server";

import { runningStatus } from "../../../../server/adapters/rail-data/index.server";
import { todayInIndia } from "../../../../server/domain/dates";

// The running-status stream: one status now, then one every `every` seconds (30 by default).
// `at` replays the simulation from a chosen moment, which is harmless: it is a simulation.
export const GET = sse(async (emit, { request, close }) => {
  const url = new URL(request.url);
  const train = url.pathname.split("/").at(-1) ?? "";
  const date = url.searchParams.get("date") ?? todayInIndia();
  const at = Number(url.searchParams.get("at"));
  const every = Math.min(60, Math.max(1, Number(url.searchParams.get("every")) || 30)) * 1000;
  const opened = Date.now();
  const now = (): number => (at > 0 ? at + (Date.now() - opened) : Date.now());
  const send = (): void => {
    const status = runningStatus(train, date, now());
    if (status === null) {
      emit("error", { message: "No such train" });
      close();
      return;
    }
    emit("status", status, { id: String(status.asOf) });
  };
  send();
  if (url.searchParams.get("once") === "1") {
    close();
    return () => {};
  }
  const timer = setInterval(send, every);
  return () => clearInterval(timer);
});
