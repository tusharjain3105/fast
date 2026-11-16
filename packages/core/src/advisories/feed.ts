// PRD-159: the signed advisory feed. Server only: nothing here is exported from @fast/core's
// browser entry, and the feed never reaches a client bundle.
//
// The envelope carries the payload as a JSON string and signs its exact UTF-8 bytes, so no
// canonical JSON form is needed: what was signed is what is parsed.

export type AdvisorySeverity = "critical" | "high" | "medium" | "low";

export const ADVISORY_SEVERITIES: readonly AdvisorySeverity[] = [
  "critical",
  "high",
  "medium",
  "low",
];

/** A shield as data (PRD-159 FR4): what to match and what to do. Applied by a later task. */
export interface ShieldRule {
  action: "reject" | "stripHeader";
  /** For `reject`: 400 or 403. */
  status?: 400 | 403;
  /** For `stripHeader`: the header to remove. */
  header?: string;
  match: ShieldMatch;
}

export interface ShieldMatch {
  method?: string[];
  /** A glob: `*` matches within a segment, `**` across segments. Never a regular expression. */
  path?: string;
  header?: { name: string; present?: boolean; equals?: string; prefix?: string };
  /** A query key that must be present. */
  query?: string;
  contentType?: string;
  /** Matches a body larger than this many bytes. */
  bodyLargerThan?: number;
}

export interface AdvisoryPatch {
  /** The `@fast/*` package to install. */
  name: string;
  version: string;
  /** The tarball's integrity, as npm writes it: `sha512-<base64>`. */
  sha512: string;
}

export interface Advisory {
  id: string;
  severity: AdvisorySeverity;
  /** The affected `@fast/*` package. */
  package: string;
  /** The affected versions, a semver range such as `>=0.2.0 <0.2.4`. */
  affected: string;
  /** The first version with the fix. */
  fixed: string;
  summary?: string;
  /** True when the fix cannot reach a built app without a rebuild: autopatch skips it. */
  rebuild?: boolean;
  shields?: ShieldRule[];
  patch?: AdvisoryPatch;
}

export interface AdvisoryFeed {
  schema: 1;
  /** Grows with every published feed; an older or equal one is a replay. */
  sequence: number;
  /** ISO 8601. */
  issuedAt: string;
  /** ISO 8601; the feed is refused after it. */
  expiresAt: string;
  /** Key ids no longer trusted, from this feed on. */
  revokedKeys: string[];
  advisories: Advisory[];
}

export interface FeedSignature {
  keyId: string;
  /** Ed25519 signature over the payload's UTF-8 bytes, base64. */
  signature: string;
}

/** What is published and cached: the payload as a string, and its signatures. */
export interface SignedFeed {
  payload: string;
  signatures: FeedSignature[];
}

/** The keys a server trusts, pinned in @fast/core, and how many must sign. */
export interface AdvisoryKeySet {
  /** Key id to the raw 32-byte Ed25519 public key, base64. */
  keys: Readonly<Record<string, string>>;
  threshold: number;
  /** Key ids pinned as revoked, on top of those the feeds revoke. */
  revoked?: readonly string[];
}

export type FeedRejection =
  | "malformed"
  | "unsigned"
  | "bad-signature"
  | "under-threshold"
  | "revoked-key"
  | "expired"
  | "replayed"
  | "sequence-jump"
  | "invalid-schema"
  | "no-keys";

export type FeedVerification =
  | { ok: true; feed: AdvisoryFeed; signedBy: string[] }
  | { ok: false; reason: FeedRejection; detail: string };

/**
 * What a server has accepted so far, kept in its cache file. Starts from the floor pinned in
 * code, never from 0, so a missing cache cannot reopen old sequence numbers.
 */
export interface HighWater {
  /** The last accepted sequence, or the pinned floor. */
  sequence: number;
  /** Every key id any accepted feed has revoked. Never shrinks. */
  revoked: readonly string[];
}

export interface VerifyOptions {
  keySet: AdvisoryKeySet;
  now: number;
  highWater: HighWater;
  /** Accept a feed past its expiry: the server's own cache, read back at boot. */
  allowExpired?: boolean;
  /** Accept the high-water sequence itself: the cached feed that set it. */
  allowSameSequence?: boolean;
}

/**
 * The most a feed's sequence may pass the last accepted one by. A stolen key could otherwise
 * sign sequence 2^53 and leave every app refusing the maintainer's recovery feed for good;
 * capped, the recovery feed needs only to sit within this bound of what apps last accepted.
 */
export const MAX_SEQUENCE_JUMP = 1000;

/** The largest feed accepted, in bytes: an advisory list, not a download. */
export const MAX_FEED_BYTES = 1_048_576;

// Digits and dots only: later tasks build file paths from these versions.
const SEMVER = /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/;
const COMPARATOR = /^(?:>=|<=|>|<|=|\^|~)?(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/;
const SRI_SHA512 = /^sha512-[A-Za-z0-9+/]{86}==$/;
const ADVISORY_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const HEADER_NAME = /^[A-Za-z0-9!#$%&'*+.^_`|~-]{1,128}$/;
const METHOD = /^[A-Z]{1,16}$/;
// Printable ASCII without spaces: a path glob, never a pattern language.
const PATH_GLOB = /^\/[\x21-\x7e]{0,511}$/;

function fail(reason: FeedRejection, detail: string): FeedVerification {
  return { ok: false, reason, detail };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function onlyKeys(value: Record<string, unknown>, allowed: readonly string[], at: string): void {
  for (const key of Object.keys(value)) {
    if (!allowed.includes(key)) throw new Error(`${at}: unknown field "${key}"`);
  }
}

function requireString(value: unknown, at: string, max = 1024): string {
  if (typeof value !== "string" || value.length === 0 || value.length > max) {
    throw new Error(`${at} must be a non-empty string`);
  }
  return value;
}

function optionalString(value: unknown, at: string, max = 1024): void {
  if (value !== undefined) requireString(value, at, max);
}

/** A strict release version, `1.2.3`: no prerelease, build tag or leading zero. */
export function isSemverVersion(value: unknown): value is string {
  return typeof value === "string" && SEMVER.test(value);
}

/**
 * A semver range of plain comparators: `>=0.2.0 <0.2.4`, `^0.2.0 || 1.0.0`. Bun.semver accepts
 * any string, garbage included, so the feed's ranges are held to this narrower form.
 */
export function isSemverRange(value: unknown): value is string {
  if (typeof value !== "string" || value.length === 0 || value.length > 256) return false;
  return value.split("||").every((alternative) => {
    const comparators = alternative.trim().split(/\s+/);
    return comparators.length > 0 && comparators.every((part) => COMPARATOR.test(part));
  });
}

function checkShieldMatch(value: unknown, at: string): void {
  if (!isRecord(value)) throw new Error(`${at} must be an object`);
  onlyKeys(value, ["method", "path", "header", "query", "contentType", "bodyLargerThan"], at);
  if (Object.keys(value).length === 0) throw new Error(`${at} must match on something`);
  if (value.method !== undefined) {
    if (!Array.isArray(value.method) || value.method.length === 0) {
      throw new Error(`${at}.method must be a non-empty array`);
    }
    for (const method of value.method) {
      if (typeof method !== "string" || !METHOD.test(method)) {
        throw new Error(`${at}.method has an invalid method`);
      }
    }
  }
  if (value.path !== undefined && (typeof value.path !== "string" || !PATH_GLOB.test(value.path))) {
    throw new Error(`${at}.path must be a glob starting with /`);
  }
  if (
    typeof value.path === "string" &&
    value.path.split("/").some((segment) => segment.includes("**") && segment !== "**")
  ) {
    throw new Error(`${at}.path: ** must be a whole segment`);
  }
  if (
    typeof value.path === "string" &&
    value.path.split("/").filter((s) => s === "**").length > 4
  ) {
    throw new Error(`${at}.path: at most four ** segments`);
  }
  if (value.header !== undefined) {
    const header = value.header;
    if (!isRecord(header)) throw new Error(`${at}.header must be an object`);
    onlyKeys(header, ["name", "present", "equals", "prefix"], `${at}.header`);
    if (typeof header.name !== "string" || !HEADER_NAME.test(header.name)) {
      throw new Error(`${at}.header.name must be a header name`);
    }
    if (header.present !== undefined && typeof header.present !== "boolean") {
      throw new Error(`${at}.header.present must be a boolean`);
    }
    optionalString(header.equals, `${at}.header.equals`);
    optionalString(header.prefix, `${at}.header.prefix`);
  }
  optionalString(value.query, `${at}.query`, 256);
  optionalString(value.contentType, `${at}.contentType`, 256);
  if (
    value.bodyLargerThan !== undefined &&
    (typeof value.bodyLargerThan !== "number" ||
      !Number.isInteger(value.bodyLargerThan) ||
      value.bodyLargerThan < 0)
  ) {
    throw new Error(`${at}.bodyLargerThan must be a whole number of bytes`);
  }
}

function checkShield(value: unknown, at: string): void {
  if (!isRecord(value)) throw new Error(`${at} must be an object`);
  onlyKeys(value, ["action", "status", "header", "match"], at);
  if (Object.is(value.action, "reject")) {
    if (value.header !== undefined) throw new Error(`${at}: a reject takes no header`);
    if (
      value.status !== undefined &&
      !Object.is(value.status, 400) &&
      !Object.is(value.status, 403)
    ) {
      throw new Error(`${at}.status must be 400 or 403`);
    }
  } else if (Object.is(value.action, "stripHeader")) {
    if (value.status !== undefined) throw new Error(`${at}: stripHeader takes no status`);
    if (typeof value.header !== "string" || !HEADER_NAME.test(value.header)) {
      throw new Error(`${at}.header must be a header name`);
    }
  } else {
    throw new Error(`${at}.action must be "reject" or "stripHeader"`);
  }
  checkShieldMatch(value.match, `${at}.match`);
  if (Object.is(value.action, "stripHeader") && isRecord(value.match)) {
    if (value.match.bodyLargerThan !== undefined) {
      throw new Error(`${at}: bodyLargerThan goes with reject, not stripHeader`);
    }
  }
}

function checkFastPackage(value: unknown, at: string): void {
  if (typeof value !== "string" || !/^@fast\/[a-z0-9-]{1,64}$/.test(value)) {
    throw new Error(`${at} must be a @fast/* package name`);
  }
}

function checkAdvisory(value: unknown, at: string): void {
  if (!isRecord(value)) throw new Error(`${at} must be an object`);
  onlyKeys(
    value,
    ["id", "severity", "package", "affected", "fixed", "summary", "rebuild", "shields", "patch"],
    at,
  );
  if (typeof value.id !== "string" || !ADVISORY_ID.test(value.id)) {
    throw new Error(`${at}.id must be an advisory id`);
  }
  if (!ADVISORY_SEVERITIES.includes(value.severity as AdvisorySeverity)) {
    throw new Error(`${at}.severity must be critical, high, medium or low`);
  }
  checkFastPackage(value.package, `${at}.package`);
  if (!isSemverRange(value.affected)) throw new Error(`${at}.affected must be a semver range`);
  if (!isSemverVersion(value.fixed)) throw new Error(`${at}.fixed must be a version`);
  optionalString(value.summary, `${at}.summary`, 4096);
  if (value.rebuild !== undefined && typeof value.rebuild !== "boolean") {
    throw new Error(`${at}.rebuild must be a boolean`);
  }
  if (value.shields !== undefined) {
    if (!Array.isArray(value.shields)) throw new Error(`${at}.shields must be an array`);
    value.shields.forEach((shield, index) => checkShield(shield, `${at}.shields[${index}]`));
  }
  if (value.patch !== undefined) {
    const patch = value.patch;
    if (!isRecord(patch)) throw new Error(`${at}.patch must be an object`);
    onlyKeys(patch, ["name", "version", "sha512"], `${at}.patch`);
    checkFastPackage(patch.name, `${at}.patch.name`);
    if (!isSemverVersion(patch.version)) throw new Error(`${at}.patch.version must be a version`);
    if (typeof patch.sha512 !== "string" || !SRI_SHA512.test(patch.sha512)) {
      throw new Error(`${at}.patch.sha512 must be sha512-<base64>`);
    }
  }
}

/** Whether the feed is past its `expiresAt`. */
export function isExpired(feed: AdvisoryFeed, now: number): boolean {
  return Date.parse(feed.expiresAt) <= now;
}

const UTC_TIMESTAMP = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,3})?Z$/;

/** ISO 8601 in UTC only, `YYYY-MM-DDTHH:MM:SS(.sss)Z`, and a real date. */
function isTimestamp(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const parts = UTC_TIMESTAMP.exec(value);
  if (parts === null) return false;
  const time = Date.parse(value);
  if (Number.isNaN(time)) return false;
  // Date.parse rolls 2026-02-31 over to March: the fields must survive the round trip.
  return new Date(time).toISOString().slice(0, 19) === value.slice(0, 19);
}

/** Throws naming the first field that does not fit the feed's schema. */
export function checkFeedSchema(value: unknown): asserts value is AdvisoryFeed {
  if (!isRecord(value)) throw new Error("the feed must be an object");
  onlyKeys(
    value,
    ["schema", "sequence", "issuedAt", "expiresAt", "revokedKeys", "advisories"],
    "feed",
  );
  if (!Object.is(value.schema, 1)) throw new Error("feed.schema must be 1");
  if (
    typeof value.sequence !== "number" ||
    !Number.isSafeInteger(value.sequence) ||
    value.sequence < 1
  ) {
    throw new Error("feed.sequence must be a positive whole number");
  }
  if (!isTimestamp(value.issuedAt)) throw new Error("feed.issuedAt must be a timestamp");
  if (!isTimestamp(value.expiresAt)) throw new Error("feed.expiresAt must be a timestamp");
  if (Date.parse(value.expiresAt) <= Date.parse(value.issuedAt)) {
    throw new Error("feed.expiresAt must be after feed.issuedAt");
  }
  if (!Array.isArray(value.revokedKeys)) throw new Error("feed.revokedKeys must be an array");
  value.revokedKeys.forEach((key, index) => requireString(key, `feed.revokedKeys[${index}]`, 128));
  if (!Array.isArray(value.advisories)) throw new Error("feed.advisories must be an array");
  value.advisories.forEach((advisory, index) =>
    checkAdvisory(advisory, `feed.advisories[${index}]`),
  );
}

function base64Bytes(value: string): Uint8Array<ArrayBuffer> | null {
  try {
    return Uint8Array.from(atob(value), (char) => char.charCodeAt(0));
  } catch {
    return null;
  }
}

async function verifySignature(
  publicKey: string,
  signature: string,
  payload: Uint8Array<ArrayBuffer>,
): Promise<boolean> {
  const raw = base64Bytes(publicKey);
  const sig = base64Bytes(signature);
  if (raw === null || sig === null || raw.length !== 32 || sig.length !== 64) return false;
  try {
    const key = await crypto.subtle.importKey("raw", raw, { name: "Ed25519" }, false, ["verify"]);
    return await crypto.subtle.verify("Ed25519", key, sig, payload);
  } catch {
    return false;
  }
}

/** Parses a fetched or cached feed into its envelope; null when it is not one. */
export function parseSignedFeed(text: string): SignedFeed | null {
  if (text.length > MAX_FEED_BYTES) return null;
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isRecord(value) || typeof value.payload !== "string") return null;
  if (value.signatures !== undefined && !Array.isArray(value.signatures)) return null;
  const signatures: FeedSignature[] = [];
  for (const entry of (value.signatures as unknown[] | undefined) ?? []) {
    if (
      !isRecord(entry) ||
      typeof entry.keyId !== "string" ||
      typeof entry.signature !== "string"
    ) {
      return null;
    }
    signatures.push({ keyId: entry.keyId, signature: entry.signature });
  }
  return { payload: value.payload, signatures };
}

/**
 * Verifies a signed feed against the pinned key set: enough distinct, unrevoked keys signed
 * its exact payload, it fits the schema, it has not expired, and its sequence is past the
 * high-water mark by at most MAX_SEQUENCE_JUMP.
 */
export async function verifyFeed(
  signed: SignedFeed,
  options: VerifyOptions,
): Promise<FeedVerification> {
  const { keySet, now, highWater, allowExpired = false, allowSameSequence = false } = options;
  if (Object.keys(keySet.keys).length === 0 || keySet.threshold < 1) {
    return fail("no-keys", "no advisory keys are pinned in this version of Fast");
  }
  if (signed.signatures.length === 0) return fail("unsigned", "the feed carries no signature");

  const payload = new TextEncoder().encode(signed.payload);
  const signers = new Set<string>();
  let badSigner: string | null = null;
  for (const { keyId, signature } of signed.signatures) {
    // Own keys only: a keyId of "constructor" must not find Object.prototype's.
    if (!Object.hasOwn(keySet.keys, keyId) || signers.has(keyId)) continue;
    const publicKey = keySet.keys[keyId];
    if (typeof publicKey !== "string") continue;
    // An invalid signature is skipped, not fatal: anyone can append one to a good feed.
    if (await verifySignature(publicKey, signature, payload)) signers.add(keyId);
    else badSigner ??= keyId;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(signed.payload);
  } catch {
    return fail("malformed", "the signed payload is not JSON");
  }
  try {
    checkFeedSchema(parsed);
  } catch (e) {
    return fail("invalid-schema", e instanceof Error ? e.message : String(e));
  }
  const feed = parsed;

  // Revocations only grow: pinned in code, every one an accepted feed carried, and this
  // feed's own, so a feed cannot count the signature of a key it revokes.
  const revoked = new Set([...(keySet.revoked ?? []), ...highWater.revoked, ...feed.revokedKeys]);
  const trusted = [...signers].filter((keyId) => !revoked.has(keyId));
  if (trusted.length < keySet.threshold) {
    if (badSigner !== null) {
      return fail("bad-signature", `the signature of key ${badSigner} does not match the feed`);
    }
    const revokedSigner = [...signers].find((keyId) => revoked.has(keyId));
    if (revokedSigner !== undefined) return fail("revoked-key", `key ${revokedSigner} is revoked`);
    return fail(
      "under-threshold",
      `${trusted.length} of the ${keySet.threshold} required signatures from pinned keys`,
    );
  }
  if (!allowExpired && isExpired(feed, now)) {
    return fail("expired", `the feed expired at ${feed.expiresAt}`);
  }
  const replayed = allowSameSequence
    ? feed.sequence < highWater.sequence
    : feed.sequence <= highWater.sequence;
  if (replayed) {
    return fail(
      "replayed",
      `sequence ${feed.sequence} is not past the last accepted ${highWater.sequence}`,
    );
  }
  if (feed.sequence - highWater.sequence > MAX_SEQUENCE_JUMP) {
    return fail(
      "sequence-jump",
      `sequence ${feed.sequence} is more than ${MAX_SEQUENCE_JUMP} past the last accepted ${highWater.sequence}`,
    );
  }
  return { ok: true, feed, signedBy: trusted };
}
