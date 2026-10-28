// Opts into server-driven navigation (PRD-33.4): on SPA nav to this route, the
// client fetches a server-rendered JSON partial instead of re-running the page.
import { url } from "@fast/core";

export const navigation = "server";
export const title = "Server Nav Page";

export default function ServerNavPage() {
  // Read once on the server, so a query-only change shows only if the partial is refetched.
  const filter = url.query.q ?? "none";
  return (
    <section data-testid="server-nav-content" style={{ padding: "1rem" }}>
      <h1 data-testid="server-nav-heading">Server-Rendered Detail</h1>
      <p data-testid="server-nav-body">This content was produced by the server on navigation.</p>
      <p data-testid="server-nav-filter">{`filter: ${filter}`}</p>
      <a href="/server-nav?q=a" data-testid="server-nav-filter-a">
        a
      </a>
      <a href="/server-nav?q=b" data-testid="server-nav-filter-b">
        b
      </a>
    </section>
  );
}
