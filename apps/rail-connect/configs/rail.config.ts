// Indian Railways booking rules as data. A rule change is a config edit, not a code change.

export type ClassCode = "1A" | "2A" | "3A" | "3E" | "SL" | "CC" | "EC" | "2S";
export type QuotaCode = "GN" | "TQ" | "PT" | "LD" | "SS";
export type TrainType = "Raj" | "Shtb" | "JShtb" | "Drnt" | "GR" | "SF" | "Exp" | "Mail" | "SKr";

export const TRAIN_TYPES: readonly TrainType[] = [
  "Raj",
  "Shtb",
  "JShtb",
  "Drnt",
  "GR",
  "SF",
  "Exp",
  "Mail",
  "SKr",
];

/** datameet's per-train class flags (1 or 0). */
export interface ClassFlags {
  first_ac: number;
  second_ac: number;
  third_ac: number;
  sleeper: number;
  chair_car: number;
  first_class: number;
}

export interface ClassRule {
  name: string;
  coachPrefix: string;
  berthsPerCoach: number;
  ac: boolean;
  /** Side-lower berths per coach sold as two RAC halves once confirmed berths run out. */
  racSideLowers: number;
  maxWaitlist: number;
  flag: keyof ClassFlags;
}

export interface Coach {
  code: string;
  cls: ClassCode;
  berths: number;
}

const CLASSES: Record<ClassCode, ClassRule> = {
  "1A": {
    name: "First AC",
    coachPrefix: "H",
    berthsPerCoach: 24,
    ac: true,
    racSideLowers: 0,
    maxWaitlist: 30,
    flag: "first_ac",
  },
  "2A": {
    name: "AC 2 Tier",
    coachPrefix: "A",
    berthsPerCoach: 48,
    ac: true,
    racSideLowers: 2,
    maxWaitlist: 150,
    flag: "second_ac",
  },
  "3A": {
    name: "AC 3 Tier",
    coachPrefix: "B",
    berthsPerCoach: 72,
    ac: true,
    racSideLowers: 4,
    maxWaitlist: 300,
    flag: "third_ac",
  },
  "3E": {
    name: "AC 3 Economy",
    coachPrefix: "M",
    berthsPerCoach: 80,
    ac: true,
    racSideLowers: 4,
    maxWaitlist: 200,
    flag: "third_ac",
  },
  SL: {
    name: "Sleeper",
    coachPrefix: "S",
    berthsPerCoach: 72,
    ac: false,
    racSideLowers: 7,
    maxWaitlist: 400,
    flag: "sleeper",
  },
  CC: {
    name: "AC Chair Car",
    coachPrefix: "C",
    berthsPerCoach: 78,
    ac: true,
    racSideLowers: 0,
    maxWaitlist: 200,
    flag: "chair_car",
  },
  EC: {
    name: "Executive Chair",
    coachPrefix: "E",
    berthsPerCoach: 56,
    ac: true,
    racSideLowers: 0,
    maxWaitlist: 50,
    flag: "first_class",
  },
  "2S": {
    name: "Second Sitting",
    coachPrefix: "D",
    berthsPerCoach: 108,
    ac: false,
    racSideLowers: 0,
    maxWaitlist: 300,
    flag: "chair_car",
  },
};

const MAIL_EXPRESS: readonly { cls: ClassCode; count: number }[] = [
  { cls: "1A", count: 1 },
  { cls: "2A", count: 2 },
  { cls: "3A", count: 5 },
  { cls: "SL", count: 10 },
];

const COACH_TEMPLATES: Record<TrainType, readonly { cls: ClassCode; count: number }[]> = {
  Raj: [
    { cls: "1A", count: 1 },
    { cls: "2A", count: 3 },
    { cls: "3A", count: 11 },
  ],
  Drnt: [
    { cls: "1A", count: 1 },
    { cls: "2A", count: 2 },
    { cls: "3A", count: 8 },
    { cls: "SL", count: 6 },
  ],
  Shtb: [
    { cls: "EC", count: 1 },
    { cls: "CC", count: 10 },
  ],
  JShtb: [
    { cls: "CC", count: 6 },
    { cls: "2S", count: 4 },
  ],
  GR: [{ cls: "3E", count: 12 }],
  SF: MAIL_EXPRESS,
  Exp: MAIL_EXPRESS,
  Mail: MAIL_EXPRESS,
  SKr: MAIL_EXPRESS,
};

export const railConfig = {
  /** Advance reservation period: bookings open this many days ahead. */
  arpDays: 120,
  holdMinutes: 10,
  chartingHoursBefore: 4,
  maxPassengers: 6,
  tatkal: { acOpens: "10:00", nonAcOpens: "11:00", maxPassengers: 4 },
  /** Share of each class's berths reserved per quota. */
  quotaSplit: { GN: 0.7, TQ: 0.15, PT: 0.05, LD: 0.05, SS: 0.05 } satisfies Record<
    QuotaCode,
    number
  >,
  classes: CLASSES,
  coachTemplates: COACH_TEMPLATES,
  cancellation: {
    /** Paise per passenger when a confirmed ticket is cancelled more than 48 hours out. */
    flatCharge: {
      "1A": 24000,
      EC: 24000,
      "2A": 20000,
      "3A": 18000,
      CC: 18000,
      "3E": 18000,
      SL: 12000,
      "2S": 6000,
    } satisfies Record<ClassCode, number>,
    /** Hours before departure, and the share of the fare kept, after the flat-charge band. */
    bands: [
      { hoursBefore: 48, share: 0.25 },
      { hoursBefore: 12, share: 0.5 },
    ],
    /** Paise per passenger kept when an RAC or waitlisted ticket is cancelled. */
    clerkage: 6000,
    racWlCutoffMinutes: 30,
    gstOnCharge: 0.05,
  },
} as const;

/**
 * A train's coaches: its type's template, keeping only the classes its flags say it carries.
 * A train with no flags set (datameet leaves some blank) keeps the whole template.
 */
export function coachesFor(type: TrainType, flags: ClassFlags): Coach[] {
  const anyFlag = Object.values(flags).some((value) => value === 1);
  const coaches: Coach[] = [];
  for (const { cls, count } of COACH_TEMPLATES[type]) {
    const rule = CLASSES[cls];
    if (anyFlag && flags[rule.flag] !== 1) continue;
    for (let index = 1; index <= count; index++) {
      coaches.push({ code: `${rule.coachPrefix}${index}`, cls, berths: rule.berthsPerCoach });
    }
  }
  return coaches;
}
