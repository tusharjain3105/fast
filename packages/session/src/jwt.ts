// HS256 JWT implementation using Bun's built-in WebCrypto API.
// We avoid third-party JWT libraries to keep the package self-contained.

const encoder = new TextEncoder();
const decoder = new TextDecoder();

function base64urlEncode(data: Uint8Array): string {
  return Buffer.from(data).toString("base64url");
}

function base64urlDecode(str: string): Uint8Array {
  return new Uint8Array(Buffer.from(str, "base64url"));
}

async function importKey(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"],
  );
}

export async function signJwt(
  data: Record<string, unknown>,
  secret: string,
  maxAge: number,
): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  const header = base64urlEncode(encoder.encode(JSON.stringify({ alg: "HS256", typ: "JWT" })));
  const payload = base64urlEncode(
    encoder.encode(JSON.stringify({ ...data, iat: now, exp: now + maxAge })),
  );
  const signingInput = `${header}.${payload}`;
  const key = await importKey(secret);
  const signature = await crypto.subtle.sign("HMAC", key, encoder.encode(signingInput));
  return `${signingInput}.${base64urlEncode(new Uint8Array(signature))}`;
}

export async function verifyJwt(
  token: string,
  secret: string,
): Promise<Record<string, unknown> | null> {
  try {
    const parts = token.split(".");
    if (parts.length !== 3) return null;

    const [header, payload, sig] = parts;
    const signingInput = `${header}.${payload}`;
    const key = await importKey(secret);

    const valid = await crypto.subtle.verify(
      "HMAC",
      key,
      // Cast required: Uint8Array<ArrayBufferLike> vs BufferSource mismatch in strict TS libs
      base64urlDecode(sig) as unknown as BufferSource,
      encoder.encode(signingInput),
    );
    if (!valid) return null;

    const parsed = JSON.parse(decoder.decode(base64urlDecode(payload))) as Record<string, unknown>;

    // Check expiry
    const now = Math.floor(Date.now() / 1000);
    if (typeof parsed.exp === "number" && parsed.exp < now) return null;

    // Remove JWT-internal claims from returned data
    const { iat, exp, ...data } = parsed;
    return data;
  } catch {
    return null;
  }
}
