/** Shape every route in this app returns on failure. */
export interface ApiError {
  error: string;
  code?: string;
}

export class RequestFailed extends Error {
  readonly status: number;
  readonly code: string | undefined;
  constructor(status: number, message: string, code?: string) {
    super(message);
    this.name = "RequestFailed";
    this.status = status;
    this.code = code;
  }
}

/**
 * fetch() for this app's JSON API.
 *
 * A failed request throws with the server's own message, which every route
 * writes for a reader. Without this each caller re-invents "is res.ok" and the
 * useful message gets swallowed into a generic "something went wrong".
 */
export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, {
    ...init,
    headers: { "Content-Type": "application/json", ...(init?.headers ?? {}) },
  });

  const text = await response.text();
  let payload: unknown = null;
  if (text !== "") {
    try {
      payload = JSON.parse(text);
    } catch {
      // A non-JSON body from a proxy or a crash page. The status still tells us
      // what happened, so fall through with the raw text as the message.
      if (!response.ok) throw new RequestFailed(response.status, text.slice(0, 200));
    }
  }

  if (!response.ok) {
    const error = payload as ApiError | null;
    throw new RequestFailed(
      response.status,
      error?.error ?? `Request failed (${response.status})`,
      error?.code,
    );
  }
  return payload as T;
}

export function post<T>(path: string, body?: unknown): Promise<T> {
  return api<T>(path, { method: "POST", body: JSON.stringify(body ?? {}) });
}

export function patch<T>(path: string, body?: unknown): Promise<T> {
  return api<T>(path, { method: "PATCH", body: JSON.stringify(body ?? {}) });
}

export function del<T>(path: string): Promise<T> {
  return api<T>(path, { method: "DELETE" });
}
