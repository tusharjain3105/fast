import { CSRF_FIELD, csrfToken } from "@fast/core/server";

import type { Ctx, PageProps } from "./$types";

// PRD-88 FR4: a no-JS form posts here. POST reads body, so it arrives parsed as an object.
export function POST({ body }: Ctx): unknown {
  return { body };
}

export function loader(): { csrf: string } {
  return { csrf: csrfToken() };
}

export default function BodyPost({ data }: PageProps<typeof loader>): Node {
  return (
    <section>
      <form method="post" action="/body-post" data-testid="parsed-form">
        <input type="hidden" name={CSRF_FIELD} value={data.csrf} />
        <input name="title" data-testid="parsed-title" />
        <input name="tag" value="a" />
        <input name="tag" value="b" />
        <button type="submit" data-testid="parsed-submit">
          Send
        </button>
      </form>
      <form method="post" action="/body-post/raw" data-testid="raw-form">
        <input type="hidden" name={CSRF_FIELD} value={data.csrf} />
        <input name="title" data-testid="raw-title" />
        <button type="submit" data-testid="raw-submit">
          Send raw
        </button>
      </form>
    </section>
  ) as Node;
}
