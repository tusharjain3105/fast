import { routes } from "@fast/core";
import { CSRF_FIELD, csrfToken } from "@fast/core/server";

import type { PageProps } from "./$types";

// A private page: kept out of the generated sitemap.xml when the app has a seo block.
export const sitemap = false;

// Only reachable through routes/admin/_middleware.ts. The session it sets is for
// server code (route handlers, rpc functions): a page hydrates in the browser,
// where server state does not exist, so it should not render from it.
// Every form post carries the visitor's CSRF token, or the server refuses it (403).
export function loader(): { csrf: string } {
  return { csrf: csrfToken() };
}

export const title = "Admin";

export default function Admin({ data }: PageProps<typeof loader>) {
  return (
    <main style={{ maxWidth: "32rem", margin: "0 auto", padding: "2.5rem 1.5rem" }}>
      <h1 style={{ color: "#38bdf8" }}>Admin</h1>
      <p>Only a logged-in caller gets this far.</p>
      <form method="post" action={routes.logout}>
        <input type="hidden" name={CSRF_FIELD} value={data.csrf} />
        <button type="submit" style={{ padding: "0.5rem 1rem", borderRadius: "0.5rem" }}>
          Log out
        </button>
      </form>
    </main>
  );
}
