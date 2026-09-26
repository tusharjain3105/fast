// Reachable only through pages/admin/_middleware.ts, which redirects a caller
// without a `user` cookie to /about. A client navigation here always reaches
// the server, so the middleware sees it too.
export default function Admin() {
  return (
    <main>
      <h1>Admin</h1>
      <p>Only callers with a user cookie get this far.</p>
      <p>POST /admin/stats to see the session the middleware put on the request.</p>
    </main>
  );
}
