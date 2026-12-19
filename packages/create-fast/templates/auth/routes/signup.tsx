import { createAuthClient, SignUp } from "@fast/auth/client";
import { routes } from "@fast/core";

const auth = createAuthClient();

export default function Page() {
  return (
    <main>
      <h1>Create an account</h1>
      <SignUp auth={auth} redirectTo={routes.admin.index} />
      <a href={routes.login}>Already have an account? Sign in</a>
    </main>
  );
}
