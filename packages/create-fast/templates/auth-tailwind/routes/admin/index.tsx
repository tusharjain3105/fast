import { Button } from "../_ui/button";
import { Card, CardBody, CardTitle } from "../_ui/card";

// Only reachable through routes/admin/_middleware.ts. The session it sets is for
// server code (route handlers, rpc functions): a page hydrates in the browser,
// where server state does not exist, so it should not render from it.
export const title = "Admin";

export default function Admin() {
  return (
    <Card>
      <CardTitle>Admin</CardTitle>
      <CardBody>
        <p className="mb-4 text-sm">Only a logged-in caller gets this far.</p>
        <form method="post" action="/logout">
          <Button type="submit" variant="outline">
            Log out
          </Button>
        </form>
      </CardBody>
    </Card>
  );
}
