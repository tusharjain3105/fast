import { form, state } from "@fast/core";

// PRD-59: form fields read bare and bind two way through bind:value.
// {userForm.name.error} is live because the compiler knows form() results are
// reactive, and bind:value={userForm.name} binds two way, setting touched on input
// and blur so validation runs.
export default function Page() {
  // Inside the component, not at module scope. On the server a module-scope
  // signal is shared by every request, so one visitor's typing would appear in
  // everyone else's render.
  const count = state<number | null>(0);

  const userForm = form({
    fields: {
      name: {
        value: "",
        validate: (v: string) => (v.trim().length < 3 ? "Name needs at least 3 characters." : null),
      },
      // A number input bound to a number field writes numbers, and null when
      // the field is cleared.
      age: {
        value: null as number | null,
        validate: (v: number | null) => {
          if (v === null) return "Age is required.";
          if (!Number.isFinite(v) || v <= 0) return "Age must be a positive number.";
          return null;
        },
      },
      role: {
        value: "",
        validate: (v: string) => (v === "" ? "Pick a role." : null),
      },
    },
    validateOn: "blur+change",
    onSubmit(values) {
      alert(`Hello ${values.name}, age ${values.age}, role ${values.role}`);
    },
  });

  return (
    <div class="space-y-4">
      <div class="grid grid-cols-2 items-center gap-4">
        <input id="count" class="border p-1" type="number" bind:value={count} />
        <button
          id="count-button"
          class="px-2 py-1 bg-blue-400 text-white rounded-xl"
          onDebouncedClick={() => (count.value = (count.value ?? 0) + 1)}
        >
          Count: {count}
        </button>

        <p>Name: {userForm.name.value}</p>
        <input id="name" class="border p-1" bind:value={userForm.name} />
        <p id="name-error" class="col-span-2 text-sm text-red-600">
          {userForm.name.error}
        </p>

        <p>Age: {userForm.age.value}</p>
        <input id="age" class="border p-1" type="number" bind:value={userForm.age} />
        <p id="age-error" class="col-span-2 text-sm text-red-600">
          {userForm.age.error}
        </p>

        <p>Role: {userForm.role.value}</p>
        <select id="role" class="border p-1" bind:value={userForm.role}>
          <option value="">Choose...</option>
          <option value="admin">Admin</option>
          <option value="editor">Editor</option>
        </select>
        <p id="role-error" class="col-span-2 text-sm text-red-600">
          {userForm.role.error}
        </p>

        <button
          id="submit"
          class="px-2 py-1 bg-blue-400 text-white rounded-xl disabled:opacity-40"
          disabled={userForm.submitting}
          onClick={() => userForm.submit()}
        >
          Submit
        </button>
        <p id="valid" class="text-sm">
          valid: {String(userForm.valid)}
        </p>
      </div>
    </div>
  );
}
