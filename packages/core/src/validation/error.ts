// What a failed input check looks like, on the wire and in the browser (PRD-145).
// No server imports: the client caller builds a ValidationError from this module.

/** One thing wrong with the input: where (keys and indexes) and what. */
export interface ValidationIssue {
  readonly path: ReadonlyArray<string | number>;
  readonly message: string;
}

/** What a failed `rpc()` call rejects with when its arguments fail their schema. */
export interface ValidationError extends Error {
  readonly name: "ValidationError";
  readonly issues: readonly ValidationIssue[];
}

export const VALIDATION_PROBLEM_TYPE = "https://fast.dev/errors/validation";

const PROBLEM_CONTENT_TYPE = "application/problem+json";

function describeIssue(issue: ValidationIssue): string {
  return issue.path.length === 0 ? issue.message : `${issue.path.join(".")}: ${issue.message}`;
}

export function validationError(issues: readonly ValidationIssue[]): ValidationError {
  const failure = new Error(`Invalid input: ${issues.map(describeIssue).join("; ")}`);
  failure.name = "ValidationError";
  return Object.assign(failure, { issues }) as ValidationError;
}

export function isValidationError(value: unknown): value is ValidationError {
  return (
    value instanceof Error &&
    Object.is(value.name, "ValidationError") &&
    Array.isArray((value as { issues?: unknown }).issues)
  );
}

/**
 * The answer to input that failed its schema (422) or could not be read at all
 * (400): `application/problem+json` carrying the issues.
 */
export function validationProblem(status: 400 | 422, issues: readonly ValidationIssue[]): Response {
  const body = {
    type: VALIDATION_PROBLEM_TYPE,
    title: Object.is(status, 422) ? "Invalid input" : "Unreadable input",
    status,
    issues,
  };
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": PROBLEM_CONTENT_TYPE },
  });
}

/** The issues of a problem+json validation answer, or undefined for any other body. */
export function problemIssues(body: unknown): ValidationIssue[] | undefined {
  if (body === null || typeof body !== "object") return undefined;
  const { type, issues } = body as { type?: unknown; issues?: unknown };
  if (!Object.is(type, VALIDATION_PROBLEM_TYPE) || !Array.isArray(issues)) return undefined;
  return issues.flatMap((issue: unknown) => {
    if (issue === null || typeof issue !== "object") return [];
    const { path, message } = issue as { path?: unknown; message?: unknown };
    if (typeof message !== "string" || !Array.isArray(path)) return [];
    const keys = path.filter((key) => typeof key === "string" || typeof key === "number");
    return [{ path: keys, message }];
  });
}
