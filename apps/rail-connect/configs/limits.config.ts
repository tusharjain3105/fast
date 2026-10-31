export interface LimitRule {
  /** Requests allowed in the window. */
  limit: number;
  windowMs: number;
}

/**
 * How often one caller may do each costly or sweepable thing. A caller is the signed-in user
 * where there is one, else the client address (see RAIL_TRUSTED_PROXY_HOPS).
 */
export const limits = {
  /** The public read API (`/api/v1`), per address. */
  publicApi: { limit: 120, windowMs: 60_000 },
  /** Planner batches; each prices up to 80 options, and one plan is three batches. */
  planner: { limit: 90, windowMs: 60_000 },
  /** Station suggestions, about one per keystroke. */
  suggest: { limit: 240, windowMs: 60_000 },
  /** Public PNR lookups: PNRs are 10 digits, so they must not be cheap to sweep. */
  pnr: { limit: 30, windowMs: 10 * 60_000 },
  /** Sign-in and sign-up codes sent from one address, to any numbers: SMS costs money. */
  signInCodes: { limit: 10, windowMs: 15 * 60_000 },
  /** New disputes per user. */
  disputeRaise: { limit: 5, windowMs: 24 * 3_600_000 },
  /** Dispute messages per user. */
  disputeWrites: { limit: 30, windowMs: 10 * 60_000 },
} satisfies Record<string, LimitRule>;

export type LimitName = keyof typeof limits;

/** Hits older than this count for no rule and are swept. */
export const LONGEST_WINDOW_MS = Math.max(...Object.values(limits).map((rule) => rule.windowMs));
