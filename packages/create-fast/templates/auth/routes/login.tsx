import { createAuthClient, SignIn } from "@fast/auth/client";
import { routes } from "@fast/core";

const auth = createAuthClient();

export default function Page() {
  return (
    <main>
      <h1>Sign in</h1>
      <SignIn auth={auth} redirectTo={routes.admin.index} />
      <a href={routes.signup}>Create an account</a>
    </main>
  );
}
