import { routes } from "@fast/core";
import { CSRF_FIELD, csrfToken } from "@fast/core/server";

import type { PageProps } from "./$types";

// One file, one URL: a browser visit renders the page, and the form posts back
// to the same URL, where POST sets the cookie routes/admin/_middleware.ts checks.
export function POST(): Response {
  return new Response(null, {
    status: 303,
    headers: {
      Location: routes.admin.index,
      "Set-Cookie": "user=demo; Path=/; HttpOnly; SameSite=Lax",
    },
  });
}

// Every form post carries the visitor's CSRF token, or the server refuses it (403).
export function loader(): { csrf: string } {
  return { csrf: csrfToken() };
}

export const title = "Sign in";

export default function Login({ data }: PageProps<typeof loader>) {
  return (
    <main style={{ maxWidth: "32rem", margin: "0 auto", padding: "2.5rem 1.5rem" }}>
      <h1 style={{ color: "#38bdf8" }}>Log in</h1>
      <p style={{ color: "#94a3b8" }}>
        /admin is guarded by middleware. This demo login sets a cookie.
      </p>
      <form method="post" action={routes.login}>
        <input type="hidden" name={CSRF_FIELD} value={data.csrf} />
        <button type="submit" style={{ padding: "0.5rem 1rem", borderRadius: "0.5rem" }}>
          Log in as demo
        </button>
      </form>
    </main>
  );
}
