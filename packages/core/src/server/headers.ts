export interface ElysiaResponseSet {
  headers: Record<string, string>;
}

/**
 * Read a request header by name, normalising the name to lowercase.
 * HTTP header names are case-insensitive per RFC 7230 §3.2.
 */
export function getHeader(
  headers: Record<string, string | undefined>,
  name: string,
): string | undefined {
  return headers[name.toLowerCase()];
}

/**
 * Write a response header with a normalised (lowercase) name.
 * Operates on Elysia's set.headers object so the value appears in the response.
 */
export function setHeader(set: ElysiaResponseSet, name: string, value: string): void {
  set.headers[name.toLowerCase()] = value;
}
