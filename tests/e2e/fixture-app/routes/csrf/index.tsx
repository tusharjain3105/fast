// PRD-78: a hand-written form with the visitor's CSRF token, which works with JavaScript off.
import { CSRF_FIELD, csrfToken } from "@fast/core/server";

export function loader(): { csrf: string } {
  return { csrf: csrfToken() };
}

export default function CsrfForm({ data }: { data: { csrf: string } }) {
  return (
    <form method="post" action="/csrf/submit">
      <input type="hidden" name={CSRF_FIELD} value={data.csrf} />
      <input name="name" />
      <button type="submit">Save</button>
    </form>
  );
}
