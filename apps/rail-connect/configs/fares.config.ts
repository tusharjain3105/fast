// An approximation of Indian Railways fares, in paise. The structure (base by distance,
// reservation, superfast, Tatkal, catering, GST on AC) follows IR; the numbers do not claim to.
import type { ClassCode, TrainType } from "./rail.config";

export interface ClassFare {
  /** Paise per km. */
  perKm: number;
  minKm: number;
  reservation: number;
  superfast: number;
  tatkal: { share: number; min: number; max: number };
  catering: number;
}

export const faresConfig = {
  classes: {
    "2S": {
      perKm: 30,
      minKm: 50,
      reservation: 1500,
      superfast: 1500,
      tatkal: { share: 0.1, min: 1000, max: 1500 },
      catering: 0,
    },
    SL: {
      perKm: 50,
      minKm: 200,
      reservation: 2000,
      superfast: 3000,
      tatkal: { share: 0.3, min: 10000, max: 20000 },
      catering: 15000,
    },
    CC: {
      perKm: 110,
      minKm: 50,
      reservation: 4000,
      superfast: 4500,
      tatkal: { share: 0.3, min: 12500, max: 22500 },
      catering: 20000,
    },
    "3E": {
      perKm: 115,
      minKm: 300,
      reservation: 4000,
      superfast: 4500,
      tatkal: { share: 0.3, min: 30000, max: 40000 },
      catering: 25000,
    },
    "3A": {
      perKm: 130,
      minKm: 300,
      reservation: 4000,
      superfast: 4500,
      tatkal: { share: 0.3, min: 30000, max: 40000 },
      catering: 25000,
    },
    "2A": {
      perKm: 190,
      minKm: 300,
      reservation: 5000,
      superfast: 4500,
      tatkal: { share: 0.3, min: 40000, max: 50000 },
      catering: 30000,
    },
    EC: {
      perKm: 230,
      minKm: 50,
      reservation: 6000,
      superfast: 7500,
      tatkal: { share: 0.3, min: 40000, max: 50000 },
      catering: 30000,
    },
    "1A": {
      perKm: 320,
      minKm: 300,
      reservation: 6000,
      superfast: 7500,
      tatkal: { share: 0.3, min: 40000, max: 50000 },
      catering: 35000,
    },
  } satisfies Record<ClassCode, ClassFare>,
  /** Trains whose fare carries the superfast charge. */
  superfastTypes: ["SF", "Raj", "Shtb", "JShtb", "Drnt", "GR"] satisfies TrainType[],
  /** Trains whose fare includes meals. */
  cateringTypes: ["Raj", "Shtb", "Drnt"] satisfies TrainType[],
  premiumTatkalMultiplier: 1.5,
  acGstRate: 0.05,
  /** Fares are rounded up to the next 5 rupees. */
  roundToPaise: 500,
} as const;
