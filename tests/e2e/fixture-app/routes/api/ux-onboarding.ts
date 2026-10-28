import type { Ctx } from "@fast/core";

import { uxOnboarding } from "../../flows/ux.flow";

// PRD-150 task 5 (U14): start a user's onboarding, finish it early, read the run back.
export async function GET({ query }: Ctx): Promise<{
  id: string;
  state: string;
  timers: number;
  live: boolean;
}> {
  const user = query.user ?? "u1";
  const started = await uxOnboarding.start({ userId: user });
  if (query.finish === "1") await uxOnboarding.send({ user }, "finished");
  const run = await uxOnboarding.get({ id: started.id });
  if (run === null || run.erased) throw new Error("no run");
  return { id: run.id, state: run.state, timers: run.timers.length, live: run.endedAt === null };
}
