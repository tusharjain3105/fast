import { type ClassCode, type QuotaCode, railConfig } from "../../configs/rail.config";
import { addDays } from "./dates";

export type Window = { open: true } | { open: false; opensAt: string };

/**
 * Tatkal and premium Tatkal open the day before the train leaves its origin: 10:00 IST for
 * AC classes, 11:00 for the rest. Other quotas are open throughout the reservation period.
 */
export function bookingWindow(input: {
  quota: QuotaCode;
  cls: ClassCode;
  originDate: string;
  now: Date;
}): Window {
  if (input.quota !== "TQ" && input.quota !== "PT") return { open: true };
  const time = railConfig.classes[input.cls].ac
    ? railConfig.tatkal.acOpens
    : railConfig.tatkal.nonAcOpens;
  const opensAt = `${addDays(input.originDate, -1)}T${time}:00+05:30`;
  return input.now.getTime() >= Date.parse(opensAt) ? { open: true } : { open: false, opensAt };
}
