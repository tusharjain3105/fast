import { error } from "@fast/core";
import { rpc } from "@fast/core/server";
import { z } from "zod";

import { planner, type Preference } from "./adapters/ai/index.server";
import { devToolsEnabled } from "./dev";
import { addDays } from "./domain/dates";
import { cachedPlan } from "./domain/planner/cached.server";
import { connectionOptions } from "./domain/planner/connections.server";
import { legOf, trainCache } from "./domain/planner/legs.server";
import { splitOptions } from "./domain/planner/split.server";
import { type Itinerary, itinerary } from "./domain/planner/types";
import { trainsBetween } from "./domain/search.server";
import { withinLimit } from "./limits.server";

const PlanInput = z.object({
  from: z.string().min(1).max(8),
  to: z.string().min(1).max(8),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  cls: z.enum(["1A", "2A", "3A", "3E", "SL", "CC", "EC", "2S"]),
  quota: z.enum(["GN", "TQ", "PT", "LD", "SS"]).default("GN"),
  prefer: z.enum(["fastest", "cheapest", "fewest-changes"]).default("fastest"),
  /** Development only: makes one batch fail, to show its error on its own. */
  fail: z.string().optional(),
});
type Plan = z.output<typeof PlanInput>;

export interface PlannedOption extends Itinerary {
  reason: string;
  explanation: string;
  /** Who put the options in this order: the language model, or the rules when it is off or failed. */
  rankedBy: "ai" | "rules";
}

async function ranked(options: Itinerary[], prefer: Preference): Promise<PlannedOption[]> {
  const judgement = await planner().judge(options, { prefer });
  const byId = new Map(options.map((option) => [option.id, option]));
  return judgement.options.flatMap((judged) => {
    const option = byId.get(judged.id);
    return option === undefined ? [] : [{ ...option, ...judged, rankedBy: judgement.rankedBy }];
  });
}

/** One key per journey and batch: a model call costs money, so a repeat within a minute is free. */
function planKey(plan: Plan, batch: string): string {
  return [batch, plan.from, plan.to, plan.date, plan.cls, plan.quota, plan.prefer].join(":");
}

/** Every batch is limited, and a dev-tools request can make one fail on purpose. */
function failIfAsked(plan: Plan, batch: string): void {
  withinLimit("planner");
  if (plan.fail === batch && devToolsEnabled())
    throw error(500, `The ${batch} batch failed on purpose.`);
}

function direct(plan: Plan): Itinerary[] {
  const train = trainCache();
  return trainsBetween(plan.from, plan.to, plan.date).flatMap((option) => {
    const found = train(option.number);
    if (found === null || !option.classes.includes(plan.cls)) return [];
    const leg = legOf(
      found,
      option.fromSeq,
      option.toSeq,
      addDays(plan.date, 1 - option.dep.day),
      plan.cls,
      plan.quota,
    );
    return leg === null || leg.departs <= Date.now() ? [] : [itinerary("direct", [leg])];
  });
}

export const planDirect = rpc(z.tuple([PlanInput]), async (plan) => {
  failIfAsked(plan, "direct");
  return cachedPlan(planKey(plan, "direct"), async () => ranked(direct(plan), plan.prefer));
});

export const planSplit = rpc(z.tuple([PlanInput]), async (plan) => {
  failIfAsked(plan, "split");
  return cachedPlan(planKey(plan, "split"), async () =>
    ranked(splitOptions(plan.from, plan.to, plan.date, plan.cls, plan.quota), plan.prefer),
  );
});

export const planConnections = rpc(z.tuple([PlanInput]), async (plan) => {
  failIfAsked(plan, "connections");
  return cachedPlan(planKey(plan, "connections"), async () =>
    ranked(connectionOptions(plan.from, plan.to, plan.date, plan.cls, plan.quota), plan.prefer),
  );
});
