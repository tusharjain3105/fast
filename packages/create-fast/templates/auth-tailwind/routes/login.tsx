import { routes } from "@fast/core";
import { CSRF_FIELD, csrfToken } from "@fast/core/server";

import type { PageProps } from "./$types";
import { Button } from "./_ui/button";
import { Card, CardBody, CardTitle } from "./_ui/card";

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
    <Card>
      <CardTitle>Log in</CardTitle>
      <CardBody>
        <p className="mb-4 text-sm text-muted-foreground">
          /admin is guarded by middleware. This demo login sets a cookie.
        </p>
        <form method="post" action={routes.login}>
          <input type="hidden" name={CSRF_FIELD} value={data.csrf} />
          <Button type="submit">Log in as demo</Button>
        </form>
      </CardBody>
    </Card>
  );
}
