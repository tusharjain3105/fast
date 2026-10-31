// The app's clock: ticks every minute and does the work due by the wall clock (chart
// preparation for now). Fast flows have no absolute-time or recurring timers (docs/gaps.md),
// so each run is an hour of one-minute steps that ends by starting the next hour's run under a
// new key; ended runs are erased after a day, so history never grows without bound.
import { type AnyFlow, flow, type FlowData } from "@fast/core/flow";
import { z } from "zod";

import { chartDueRuns } from "../server/domain/charting.server";
import { booking } from "./booking.flow";
import { startRefund } from "./refund.flow";

export const TICKS_PER_RUN = 60;

/** The work of one tick: chart due runs, tell each booking who was dropped, start refunds. */
export async function clockWork(now: number): Promise<void> {
  for (const charted of chartDueRuns(now)) {
    for (const dropped of charted.dropped) {
      await booking.send(
        { pnr: dropped.pnr },
        "dropped",
        { passengers: dropped.passengers },
        {
          eventId: `drop:${dropped.pnr}:${charted.runId}`,
        },
      );
      await startRefund(dropped.refundId);
    }
  }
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

/** The clock run for the current hour; starting it again is a no-op while it runs. */
export async function startClock(now: number = Date.now()): Promise<void> {
  await clock.start({ slot: Math.floor(now / 3_600_000) });
}
