import { type ClassCode, type QuotaCode, railConfig } from "../../configs/rail.config";

export interface RefundInput {
  status: "CNF" | "RAC" | "WL";
  cls: ClassCode;
  quota: QuotaCode;
  /** What this passenger paid, paise. */
  farePaid: number;
  /** When the train leaves the passenger's boarding station, epoch ms. */
  departsAt: number;
  now: number;
  charted: boolean;
}

export interface Refund {
  refund: number;
  charge: number;
  reason: string;
}

function settle(farePaid: number, charge: number, reason: string): Refund {
  const kept = Math.min(farePaid, Math.max(0, Math.round(charge)));
  return { refund: farePaid - kept, charge: kept, reason };
}

/** Indian Railways' cancellation rules for one passenger (spec 6, configs/rail.config.ts). */
export function refundFor(input: RefundInput): Refund {
  const rules = railConfig.cancellation;
  const minutesLeft = (input.departsAt - input.now) / 60_000;

  if (input.status !== "CNF") {
    if (minutesLeft < rules.racWlCutoffMinutes) {
      return settle(input.farePaid, input.farePaid, "No refund within 30 minutes of departure");
    }
    return settle(input.farePaid, rules.clerkage, "RAC or waitlisted, cancelled before departure");
  }
  if (input.quota === "TQ" || input.quota === "PT") {
    return settle(input.farePaid, input.farePaid, "No refund on a confirmed Tatkal ticket");
  }
  if (input.charted) {
    return settle(
      input.farePaid,
      input.farePaid,
      "No refund on a confirmed ticket after the chart is prepared",
    );
  }
  const flat =
    rules.flatCharge[input.cls] * (railConfig.classes[input.cls].ac ? 1 + rules.gstOnCharge : 1);
  const hoursLeft = minutesLeft / 60;
  const [first, second] = rules.bands;
  if (first !== undefined && hoursLeft > first.hoursBefore) {
    return settle(input.farePaid, flat, "Cancelled more than 48 hours before departure");
  }
  if (first !== undefined && second !== undefined && hoursLeft > second.hoursBefore) {
    return settle(
      input.farePaid,
      Math.max(flat, input.farePaid * first.share),
      "Cancelled 48 to 12 hours before departure",
    );
  }
  if (second !== undefined && hoursLeft > railConfig.chartingHoursBefore) {
    return settle(
      input.farePaid,
      Math.max(flat, input.farePaid * second.share),
      "Cancelled 12 to 4 hours before departure",
    );
  }
  return settle(
    input.farePaid,
    input.farePaid,
    "No refund on a confirmed ticket after the chart is prepared",
  );
}
