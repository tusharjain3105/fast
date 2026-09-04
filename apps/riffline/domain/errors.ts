/**
 * A rejected write with a stable machine-readable code.
 *
 * Route handlers map `code` to a status and the message straight to the user,
 * so messages are written for a reader, not a log.
 */
export type RiffErrorCode =
  | "empty-body"
  | "body-too-long"
  | "not-found"
  | "deleted"
  | "forbidden"
  | "unauthenticated"
  | "conflict"
  | "invalid";

export class RiffError extends Error {
  readonly code: RiffErrorCode;
  constructor(code: RiffErrorCode, message: string) {
    super(message);
    this.name = "RiffError";
    this.code = code;
  }
}

const STATUS: Record<RiffErrorCode, number> = {
  "empty-body": 400,
  "body-too-long": 400,
  invalid: 400,
  unauthenticated: 401,
  forbidden: 403,
  "not-found": 404,
  deleted: 410,
  conflict: 409,
};

export function statusFor(error: RiffError): number {
  return STATUS[error.code];
}
