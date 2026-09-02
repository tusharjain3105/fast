/** Riff body length, counted in code points so emoji cost one character each. */
export const MAX_RIFF_LENGTH = 500;

/** Feed page size. */
export const FEED_PAGE_SIZE = 20;

/** Slots per feed page held for recent riffs the score would otherwise bury. */
export const FEED_FRESH_SLOTS = 3;

/** Seconds a built feed page stays cached. */
export const FEED_CACHE_TTL = 15;

/**
 * Account constraints, shared by the sign-up form and the server.
 *
 * They live here rather than in domain/users.ts because a page importing them
 * would pull that module's server-only body (argon2 hashing through `Bun`)
 * into the browser bundle, where `Bun` does not exist.
 */
export const MIN_HANDLE_LENGTH = 3;
export const MAX_HANDLE_LENGTH = 20;
export const MIN_PASSWORD_LENGTH = 8;
