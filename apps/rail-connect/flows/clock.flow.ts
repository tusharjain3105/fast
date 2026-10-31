// The app's clock: ticks every minute and does the work due by the wall clock (chart
// preparation for now). Fast flows have no absolute-time or recurring timers (docs/gaps.md),
// so each run is an hour of one-minute steps that ends by starting the next hour's run under a
// new key; ended runs are erased after a day, so history never grows without bound.
import { type AnyFlow, flow, type FlowData } from "@fast/core/flow";
import { z } from "zod";

import {
  chartDueRuns,
  dropDelivered,
  pendingDrops,
  requestedRefunds,
} from "../server/domain/charting.server";
import { sweepLimits } from "../server/limits.server";
import { booking } from "./booking.flow";
import { startRefund } from "./refund.flow";

export const TICKS_PER_RUN = 60;

/**
 * The work of one tick: chart due runs, then deliver what charting left in its outbox and start
 * any refund still waiting. Both hand-offs are read back from tables, so a tick that fails
 * half-way is finished by the next one.
 */
export async function clockWork(now: number): Promise<void> {
  sweepLimits(now);
  chartDueRuns(now);
  for (const drop of pendingDrops()) {
    const result = await booking.send(
      { pnr: drop.pnr },
      "dropped",
      { passengers: drop.passengers },
      { eventId: `drop:${drop.pnr}:${drop.run}` },
    );
    // A conflict (the passenger was mid-step) is retried next tick; anything else is final.
    if (result.reason !== "conflict") dropDelivered(drop.id);
  }
  for (const refundId of requestedRefunds(now)) await startRefund(refundId);
}

type Step = (args: { effect: (name: "tick", args: Record<string, never>) => void }) => void;
const tick: Step = ({ effect }) => effect("tick", {});

// The last step starts the next hour's clock; a typed reference breaks the definition's
// reference to itself.
let nextClock: AnyFlow | undefined;
async function startNextHour({
  data,
  start,
}: {
  data: { slot: number };
  start: (other: AnyFlow, input: FlowData) => Promise<void>;
}): Promise<void> {
  if (nextClock !== undefined) await start(nextClock, { slot: data.slot + 1 });
}

export const clock = flow.steps(
  "clock",
  {
    data: z.object({ slot: z.number().int() }),
    per: ({ slot }: { slot: number }) => String(slot),
    from: "server",
    retain: "1d",
    effects: { tick: () => clockWork(Date.now()) },
  },
  [...Array.from({ length: TICKS_PER_RUN }, () => [tick, "1m"] as const).flat(), startNextHour],
);

nextClock = clock;

/** Starts the clock unless one is already running, so restarts never add a second chain. */
export async function startClock(now: number = Date.now()): Promise<void> {
  const live = await clock.list({ live: true, limit: 1 });
  if (live.length > 0) return;
  await clock.start({ slot: Math.floor(now / 3_600_000) });
}
