import { faresConfig } from "../../configs/fares.config";
import {
  type ClassCode,
  type QuotaCode,
  railConfig,
  type TrainType,
} from "../../configs/rail.config";

export interface FareInput {
  distanceKm: number;
  cls: ClassCode;
  quota: QuotaCode;
  trainType: TrainType;
  passengers: number;
}

/** Every amount in paise; components are per passenger. */
export interface FareBreakdown {
  base: number;
  reservation: number;
  superfast: number;
  tatkal: number;
  catering: number;
  gst: number;
  perPassenger: number;
  total: number;
}

export function fareFor({
  distanceKm,
  cls,
  quota,
  trainType,
  passengers,
}: FareInput): FareBreakdown {
  const rule = faresConfig.classes[cls];
  const base = Math.round(Math.max(distanceKm, rule.minKm) * rule.perKm);
  const superfast = (faresConfig.superfastTypes as readonly TrainType[]).includes(trainType)
    ? rule.superfast
    : 0;
  const catering = (faresConfig.cateringTypes as readonly TrainType[]).includes(trainType)
    ? rule.catering
    : 0;
  const tatkalBase = Math.min(
    rule.tatkal.max,
    Math.max(rule.tatkal.min, Math.round(base * rule.tatkal.share)),
  );
  const tatkal =
    quota === "TQ"
      ? tatkalBase
      : quota === "PT"
        ? Math.round(tatkalBase * faresConfig.premiumTatkalMultiplier)
        : 0;
  const beforeTax = base + rule.reservation + superfast + tatkal + catering;
  const gst = railConfig.classes[cls].ac ? Math.round(beforeTax * faresConfig.acGstRate) : 0;
  const step = faresConfig.roundToPaise;
  const perPassenger = Math.ceil((beforeTax + gst) / step) * step;
  return {
    base,
    reservation: rule.reservation,
    superfast,
    tatkal,
    catering,
    gst,
    perPassenger,
    total: perPassenger * passengers,
  };
}
