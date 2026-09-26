import { bind, compute, form, Show, state } from "@fast/core";

// Repro for PRD-59: `{userForm.name.error}` never updates, because the compiler
// only wraps expressions it recognises as reactive. The compute() wrappers below
// are the workaround PRD-59 removes the need for.
export default function Page() {
  // Inside the component, not at module scope. On the server a module-scope
  // signal is shared by every request, so one visitor's typing would appear in
  // everyone else's render.
  const count = state(0);

  const userForm = form({
    fields: {
      name: {
        value: "",
        validate: (v: string) => (v.trim().length < 3 ? "Name needs at least 3 characters." : null),
      },
      // Inputs always hand back text, and bind() does no coercion, so the field
      // is a string and the number conversion happens at submit.
      age: {
        value: "",
        validate: (v: string) => {
          if (v.trim() === "") return "Age is required.";
          const n = Number(v);
          if (!Number.isFinite(n) || n <= 0) return "Age must be a positive number.";
          return null;
        },
      },
      role: {
        value: "",
        validate: (v: string) => (v.trim() === "" ? "Pick a role." : null),
      },
    },
    validateOn: "blur+change",
    onSubmit(values) {
      alert(`Hello ${values.name}, age ${Number(values.age)}, role ${values.role}`);
    },
  });

  return (
    <div class="space-y-4">
      <div class="grid grid-cols-2 items-center gap-4">
        {/* There is no `bind` prop. onValueChange hands you the value directly. */}
        <input
          class="border p-1"
          value={count.value}
          onValueChange={(v: string) => (count.value = Number(v) || 0)}
        />
        <button
          class="px-2 py-1 bg-blue-400 text-white rounded-xl"
          onDebouncedClick={() => count.value++}
        >
          Count: {count}
        </button>

        <p>
          <div>Name: {userForm.name}</div>
          <p class="col-span-2 text-sm text-red-600">{userForm.name.error ?? ""}</p>
        </p>
        <input class="border p-1" {...bind(userForm.name)} />

        <p>Age: {userForm.age.value}</p>
        <input class="border p-1" {...bind(userForm.age)} />
        <Show when={compute(() => userForm.age.error !== null)}>
          <p class="col-span-2 text-sm text-red-600">{compute(() => userForm.age.error ?? "")}</p>
        </Show>

        <p>Role: {userForm.role.value}</p>
        <input class="border p-1" {...bind(userForm.role)} />
        <Show when={compute(() => userForm.role.error !== null)}>
          <p class="col-span-2 text-sm text-red-600">{compute(() => userForm.role.error ?? "")}</p>
        </Show>

        <button
          class="px-2 py-1 bg-blue-400 text-white rounded-xl disabled:opacity-40"
          disabled={compute(() => userForm.submitting)}
          onClick={() => userForm.submit()}
        >
          Submit
        </button>
        <p class="text-sm">valid: {compute(() => String(userForm.valid))}</p>
      </div>
    </div>
  );
}
