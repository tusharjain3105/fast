// PRD-153: the "equal security" comparison holds only if both sides do the same security
// work. Every target in it must pass these checks, against Fast's defaults: the same
// security headers (values may differ only in a nonce), a new nonce on every page load
// that is the one the page's inline blocks carry, a cross-site form post refused, an
// oversized body refused (by its length and chunked), and a prototype key refused.

/** The six headers Fast sends on every response by default, lower-cased. */
export const COMMON_SECURITY_HEADERS: Readonly<Record<string, string>> = {
  "cross-origin-opener-policy": "same-origin",
  "cross-origin-resource-policy": "same-origin",
  "permissions-policy": "camera=(), microphone=(), geolocation=(), payment=()",
  "referrer-policy": "strict-origin-when-cross-origin",
  "strict-transport-security": "max-age=31536000; includeSubDomains",
  "x-content-type-options": "nosniff",
};

/** Fast's default page policy, its nonce written as N. */
export const PAGE_POLICY =
  "default-src 'self'; script-src 'nonce-N' 'strict-dynamic' 'self' https:; " +
  "style-src 'self' 'nonce-N'; style-src-attr 'unsafe-inline'; img-src 'self' data: blob:; " +
  "font-src 'self'; connect-src 'self'; worker-src 'self'; base-uri 'self'; " +
  "form-action 'self'; frame-ancestors 'none'; object-src 'none'";

/**
 * Every header name that is a security header, Fast's or helmet's: a target that sends one
 * Fast does not is doing different work, and is told so.
 */
export const SECURITY_HEADER_NAMES: readonly string[] = [
  ...Object.keys(COMMON_SECURITY_HEADERS),
  "content-security-policy",
  "content-security-policy-report-only",
  "cross-origin-embedder-policy",
  "origin-agent-cluster",
  "x-dns-prefetch-control",
  "x-download-options",
  "x-frame-options",
  "x-permitted-cross-domain-policies",
  "x-xss-protection",
];

/** The body limit Fast refuses past by default: 1 MiB. */
export const BODY_LIMIT = 1_048_576;

const NONCE_SOURCE = /'nonce-([^']+)'/g;

/** The response's security headers, CSP nonces written as N. */
export function securityHeadersOf(headers: Headers): Record<string, string> {
  const found: Record<string, string> = {};
  for (const name of SECURITY_HEADER_NAMES) {
    const value = headers.get(name);
    if (value !== null) found[name] = value.replace(NONCE_SOURCE, "'nonce-N'");
  }
  return found;
}

/** What differs from `expected`, one line per header; empty when the sets match. */
export function headerDifferences(
  route: string,
  actual: Record<string, string>,
  expected: Record<string, string>,
): string[] {
  const problems: string[] = [];
  for (const name of new Set([...Object.keys(expected), ...Object.keys(actual)])) {
    const want = expected[name];
    const got = actual[name];
    if (Object.is(want, got)) continue;
    if (want === undefined) problems.push(`${route}: sends ${name}, which Fast does not`);
    else if (got === undefined) problems.push(`${route}: no ${name} (Fast sends "${want}")`);
    else problems.push(`${route}: ${name} is "${got}", Fast's is "${want}"`);
  }
  return problems;
}

/** The nonce a page's policy names; null for none, or for two different ones. */
export function policyNonce(policy: string | null): string | null {
  const nonces = new Set([...(policy ?? "").matchAll(NONCE_SOURCE)].map((match) => match[1]));
  return nonces.size === 1 ? ([...nonces][0] ?? null) : null;
}

/** The nonce attribute of every inline block in a page. */
export function pageNonces(html: string): string[] {
  return [...html.matchAll(/ nonce="([^"]*)"/g)].map((match) => match[1] ?? "");
}

export interface SecurityProbe {
  /** Sent on every request, e.g. the batteries session cookie. */
  cookie?: string;
}

function headersFor(probe: SecurityProbe, extra: Record<string, string> = {}): Headers {
  const headers = new Headers(extra);
  if (probe.cookie !== undefined) headers.set("cookie", probe.cookie);
  return headers;
}

async function statusOf(response: Response): Promise<number> {
  await response.body?.cancel();
  return response.status;
}

// A cross-site page's forged form: no token, another origin.
const CROSS_SITE = { origin: "https://attacker.example", "sec-fetch-site": "cross-site" };

/** One line per check the server fails; empty when it does Fast's security work. */
export async function checkSecurityConformance(
  baseUrl: string,
  probe: SecurityProbe = {},
): Promise<string[]> {
  const problems: string[] = [];

  const json = await fetch(`${baseUrl}/json`, { headers: headersFor(probe) });
  await json.body?.cancel();
  problems.push(
    ...headerDifferences("GET /json", securityHeadersOf(json.headers), COMMON_SECURITY_HEADERS),
  );

  const nonces: string[] = [];
  for (let load = 0; load < 2; load++) {
    const page = await fetch(`${baseUrl}/ssr`, { headers: headersFor(probe) });
    const html = await page.text();
    const expected = { ...COMMON_SECURITY_HEADERS, "content-security-policy": PAGE_POLICY };
    if (load === 0) {
      problems.push(...headerDifferences("GET /ssr", securityHeadersOf(page.headers), expected));
    }
    const nonce = policyNonce(page.headers.get("content-security-policy"));
    if (nonce === null) {
      problems.push("GET /ssr: the policy names no single nonce");
      continue;
    }
    nonces.push(nonce);
    const marks = pageNonces(html);
    if (marks.length === 0) problems.push("GET /ssr: no inline block carries a nonce");
    if (marks.some((mark) => mark !== nonce)) {
      problems.push("GET /ssr: an inline block's nonce is not the policy's");
    }
  }
  if (nonces.length === 2 && Object.is(nonces[0], nonces[1])) {
    problems.push("GET /ssr: the same nonce on two page loads");
  }

  for (const type of ["application/x-www-form-urlencoded", "text/plain"]) {
    const forged = await fetch(`${baseUrl}/echo`, {
      method: "POST",
      headers: headersFor(probe, { ...CROSS_SITE, "content-type": type }),
      body: type === "text/plain" ? '{"id":1}' : "id=1",
    });
    const status = await statusOf(forged);
    if (status !== 403) problems.push(`POST /echo cross-site as ${type}: ${status}, not 403`);
  }

  const oversized = `"${"x".repeat(BODY_LIMIT)}"`;
  const fixed = await fetch(`${baseUrl}/echo`, {
    method: "POST",
    headers: headersFor(probe, { "content-type": "application/json" }),
    body: oversized,
  });
  const fixedStatus = await statusOf(fixed);
  if (fixedStatus !== 413) {
    problems.push(`POST /echo over ${BODY_LIMIT} bytes by Content-Length: ${fixedStatus}, not 413`);
  }
  const chunks = new TextEncoder().encode(oversized);
  const chunked = await fetch(`${baseUrl}/echo`, {
    method: "POST",
    headers: headersFor(probe, { "content-type": "application/json" }),
    body: new ReadableStream<Uint8Array>({
      start(controller) {
        for (let at = 0; at < chunks.length; at += 65_536) {
          controller.enqueue(chunks.subarray(at, at + 65_536));
        }
        controller.close();
      },
    }),
    duplex: "half",
  } as RequestInit);
  const chunkedStatus = await statusOf(chunked);
  if (chunkedStatus !== 413) {
    problems.push(`POST /echo over ${BODY_LIMIT} bytes chunked: ${chunkedStatus}, not 413`);
  }

  for (const body of ['{"__proto__":{"admin":true}}', '{"constructor":{"prototype":{}}}']) {
    const poisoned = await fetch(`${baseUrl}/echo`, {
      method: "POST",
      headers: headersFor(probe, { "content-type": "application/json" }),
      body,
    });
    const status = await statusOf(poisoned);
    if (status !== 400) problems.push(`POST /echo ${body}: ${status}, not 400`);
  }
  return problems;
}
