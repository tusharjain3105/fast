const ORIGIN = "https://rail-connect.invalid";

/**
 * A ?next= target, only when it stays on this site; "/" otherwise. Browsers treat "\" like
 * "/" and drop tabs and newlines, so "/\evil.com" is another site: parse, then compare origins.
 */
export function safeNext(value: string | null): string {
  if (value === null || !value.startsWith("/")) return "/";
  // oxlint-disable-next-line no-control-regex -- matching control characters is the point here
  if (/[\\\u0000-\u001f]/.test(value) || /%5c/i.test(value)) return "/";
  try {
    const url = new URL(value, ORIGIN);
    return url.origin === ORIGIN ? `${url.pathname}${url.search}${url.hash}` : "/";
  } catch {
    return "/";
  }
}
