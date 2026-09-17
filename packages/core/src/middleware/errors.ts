// Its own module so scan.ts and run.ts can both throw it without importing
// each other.

/** Thrown for anything that makes a middleware chain unusable or unsafe. */
export class MiddlewareError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "MiddlewareError";
  }
}
