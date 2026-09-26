import { bind, compute, form, Show, state } from "@fast/core";

// Demonstrates input binding: bind() spreads value + onValueChange + onBlur
// onto an input, and every field owns its own signal, so a keystroke in one
// field touches only the nodes that read that field.
export default function Page() {
  const submitted = state("");

  const signup = form({
    fields: {
      handle: {
        value: "",
        validate: (v: string) => (v.length < 3 ? "At least 3 characters." : null),
      },
      email: {
        value: "",
        validate: (v: string) => (v.includes("@") ? null : "That is not an email address."),
      },
    },
    validateOn: "blur+change",
    onSubmit(values) {
      submitted.value = JSON.stringify(values);
    },
  });

  // Patch counters. onRender fires on the element each time that node is
  // patched, so these prove which nodes a keystroke actually touched.
  let handlePatches = 0;
  let emailPatches = 0;

  return (
    <div className="space-y-6">
      <h1 className="text-3xl font-bold tracking-tight">Input binding</h1>

      <form
        className="space-y-4"
        onSubmit={(e: Event) => {
          e.preventDefault();
          signup.submit();
        }}
      >
        <div className="space-y-1">
          <label className="text-sm font-medium">Handle</label>
          <input
            id="handle"
            className="w-full rounded border px-3 py-2"
            placeholder="at least 3 characters"
            {...bind(signup.handle)}
          />
          <p
            id="handle-mirror"
            className="text-sm text-muted-foreground"
            onRender={() => {
              handlePatches += 1;
              document.getElementById("handle-count")!.textContent = String(handlePatches);
            }}
          >
            {signup.handle.value}
          </p>
          <Show when={compute(() => signup.handle.error !== null)}>
            <p id="handle-error" className="text-sm text-red-600">
              {compute(() => signup.handle.error ?? "")}
            </p>
          </Show>
        </div>

        <div className="space-y-1">
          <label className="text-sm font-medium">Email</label>
          <input
            id="email"
            className="w-full rounded border px-3 py-2"
            placeholder="you@example.com"
            {...bind(signup.email)}
          />
          <p
            id="email-mirror"
            className="text-sm text-muted-foreground"
            onRender={() => {
              emailPatches += 1;
              document.getElementById("email-count")!.textContent = String(emailPatches);
            }}
          >
            {signup.email.value}
          </p>
        </div>

        <button
          id="submit"
          className="rounded bg-black px-4 py-2 text-white disabled:opacity-40"
          disabled={compute(() => !signup.valid || signup.submitting)}
        >
          Create account
        </button>
      </form>

      <div className="rounded border p-4 text-sm">
        <p>
          handle node patched: <span id="handle-count">0</span>
        </p>
        <p>
          email node patched: <span id="email-count">0</span>
        </p>
        <p id="submitted">{submitted.value}</p>
      </div>
    </div>
  );
}
