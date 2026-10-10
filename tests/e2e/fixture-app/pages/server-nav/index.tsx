// Opts into server-driven navigation (PRD-33.4): on SPA nav to this route, the
// client fetches a server-rendered JSON partial instead of re-running the page.
export const navigation = "server";
export const title = "Server Nav Page";

export default function ServerNavPage() {
  return (
    <section data-testid="server-nav-content" style={{ padding: "1rem" }}>
      <h1 data-testid="server-nav-heading">Server-Rendered Detail</h1>
      <p data-testid="server-nav-body">This content was produced by the server on navigation.</p>
    </section>
  );
}
