// PRD-159 FR3: why a patch was not applied, by kind, so the supervisor decides by type and not
// by message. Refused content is final and marks the version bad; a transient failure (the
// network, the registry's answer) is tried again later. Anything untyped counts as refused.

const REFUSED = "PatchRefused";
const TRANSIENT = "PatchTransient";

function tagged(name: string, message: string, cause?: unknown): Error {
  const error = new Error(message, cause === undefined ? undefined : { cause });
  error.name = name;
  return error;
}

/** The patch itself is not acceptable: never tried again. */
export function patchRefused(message: string, cause?: unknown): Error {
  return tagged(REFUSED, message, cause);
}

/** The patch could not be fetched this time: tried again later. */
export function patchTransient(message: string, cause?: unknown): Error {
  return tagged(TRANSIENT, message, cause);
}

export function isPatchRefused(error: unknown): boolean {
  return error instanceof Error && Object.is(error.name, REFUSED);
}

/** Only a typed transient failure is retried; every other failure is final. */
export function isPatchTransient(error: unknown): boolean {
  return error instanceof Error && Object.is(error.name, TRANSIENT);
}
