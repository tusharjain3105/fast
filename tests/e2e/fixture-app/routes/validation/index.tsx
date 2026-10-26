import { isValidationError, query, state } from "@fast/core";

import { getAccount, renameRiff } from "../../server/accounts.server";

// PRD-145: a server function called with bad arguments rejects with the schema's
// issues, and a response schema keeps undeclared columns on the server.
export default function ValidationPage() {
  const account = query(() => getAccount(), { key: "validation-account" });
  const result = state("(not called)");
  const fetched = state("(not fetched)");

  async function rename(title: string, bpm: number): Promise<void> {
    try {
      result.value = await renameRiff(title, bpm);
    } catch (error) {
      result.value = isValidationError(error)
        ? error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`).join("; ")
        : String(error);
    }
  }

  return (
    <section>
      <p data-testid="account-email">{account.data.value?.email ?? "loading"}</p>
      <p data-testid="rename-result">{result.value}</p>
      <p data-testid="account-fetched">{fetched.value}</p>
      <button data-testid="rename-good" onClick={() => void rename("  Blue riff ", 120)}>
        Good
      </button>
      <button data-testid="rename-bad" onClick={() => void rename("   ", 400)}>
        Bad
      </button>
      <button
        data-testid="account-rpc"
        onClick={async () => {
          const again = await getAccount();
          fetched.value = Object.keys(again).join(",");
        }}
      >
        Account via rpc
      </button>
      <button
        data-testid="account-route"
        onClick={async () => {
          const body = (await (await fetch("/api/account")).json()) as Record<string, unknown>;
          fetched.value = Object.keys(body).join(",");
        }}
      >
        Account via route
      </button>
    </section>
  );
}
