import { formatDuration, formatRupees } from "../../../ui/format";
import type { Itinerary } from "../../domain/planner/types";
import type { Judgement, Planner, Preference } from "./index.server";

const MINUTE = 60_000;

/** Lower is better. Uncertain seats outweigh any gain in time or money. */
function score(option: Itinerary, prefer: Preference): number {
  const base =
    prefer === "cheapest"
      ? option.fare / 100
      : prefer === "fewest-changes"
        ? option.legs.length * 10_000 + option.durationMin
        : option.durationMin;
  let penalty = 0;
  if (option.risks.includes("waitlisted-leg")) penalty += 1_000_000;
  if (option.risks.includes("rac-leg")) penalty += 100_000;
  if (option.risks.includes("tight-connection")) penalty += prefer === "fastest" ? 30 : 300;
  if (option.risks.includes("road-transfer")) penalty += 60;
  return base + penalty;
}

function reasonFor(option: Itinerary, prefer: Preference, best: boolean): string {
  if (option.risks.includes("waitlisted-leg")) return "Only if you can wait for a waitlisted leg";
  if (option.risks.includes("rac-leg")) return "RAC on one leg: a shared berth until it confirms";
  if (best)
    return prefer === "cheapest"
      ? "Cheapest with seats"
      : prefer === "fewest-changes"
        ? "Fewest changes"
        : "Fastest with seats";
  if (option.kind === "direct") return "No change of train";
  if (option.kind === "split") return "Same train, one change of seat";
  return `${formatDuration(option.durationMin)}, ${formatRupees(option.fare)}`;
}

function wait(option: Itinerary): string {
  const [first, second] = option.legs;
  if (first === undefined || second === undefined) return "";
  return formatDuration(Math.round((second.departs - first.arrives) / MINUTE));
}

export const rulesRanker = {
  rank(
    itineraries: readonly Itinerary[],
    { prefer }: { prefer: Preference },
  ): { id: string; reason: string }[] {
    const sorted = [...itineraries].sort((a, b) => score(a, prefer) - score(b, prefer));
    return sorted.map((option, index) => ({
      id: option.id,
      reason: reasonFor(option, prefer, index === 0),
    }));
  },

  explain(option: Itinerary): string {
    const [first, second] = option.legs;
    const parts: string[] = [];
    if (first === undefined) return "";
    if (option.kind === "direct" || second === undefined) {
      parts.push(`Direct on ${first.train} ${first.name}, ${formatDuration(option.durationMin)}.`);
    } else if (option.kind === "split") {
      parts.push(
        `Stay on ${first.train} the whole way, on two tickets: change seats at ${first.toCode}.`,
      );
    } else if (option.kind === "transfer" && option.transfer !== undefined) {
      parts.push(
        `${first.train} to ${first.toCode}, then ${option.transfer.km} km by road to ${option.transfer.toCode} (allow ${option.transfer.minutes} min), then ${second.train} to ${second.toCode}. Wait in all: ${wait(option)}.`,
      );
    } else {
      parts.push(
        `${first.train} to ${first.toCode}, wait ${wait(option)}, then ${second.train} to ${second.toCode}.`,
      );
    }
    if (option.risks.includes("waitlisted-leg"))
      parts.push("One leg is on the waitlist: it may not confirm.");
    if (option.risks.includes("rac-leg"))
      parts.push("One leg is RAC: a shared berth until it confirms.");
    if (option.risks.includes("tight-connection"))
      parts.push("The change is tight if the first train runs late.");
    if (option.risks.includes("overnight-wait")) parts.push("The wait runs overnight.");
    return parts.join(" ");
  },
};

export const rulesPlanner: Planner = {
  async judge(itineraries, prefs): Promise<Judgement> {
    const byId = new Map(itineraries.map((option) => [option.id, option]));
    return {
      rankedBy: "rules",
      options: rulesRanker.rank(itineraries, prefs).flatMap(({ id, reason }) => {
        const option = byId.get(id);
        return option === undefined
          ? []
          : [{ id, reason, explanation: rulesRanker.explain(option) }];
      }),
    };
  },
};
