import { bind, form, query, state } from "@fast/core";

// PRD-59 fixture: every row of the two way binding control matrix, plus the
// reactive reads the compiler used to miss ({f.name.error}, {q.loading}).
export default function BindingPage() {
  const text = state("hello");
  const oneWay = state("fixed");
  const agreed = state(false);
  const age = state<number | null>(30);
  const colours = state<string[]>(["green"]);
  const size = state("m");
  const orphan = state("xl");

  const viaValue = form({
    validateOn: "blur",
    fields: { name: { value: "", validate: (v: string) => (v.length < 3 ? "too short" : null) } },
  });
  const viaBind = form({
    validateOn: "blur",
    fields: { name: { value: "", validate: (v: string) => (v.length < 3 ? "too short" : null) } },
  });

  const slow = query(async () => {
    await new Promise((resolve) => setTimeout(resolve, 400));
    return "loaded";
  });

  return (
    <section data-testid="binding-page" style={{ padding: "1rem" }}>
      <input data-testid="text" value={text} />
      <span data-testid="text-out">{text}</span>

      <input data-testid="one-way" value={oneWay.value} />
      <span data-testid="one-way-out">{oneWay}</span>

      <input data-testid="agreed" type="checkbox" checked={agreed} />
      <span data-testid="agreed-out">{String(agreed.value)}</span>

      <input data-testid="age" type="number" value={age} />
      <span data-testid="age-out">{JSON.stringify(age.value)}</span>

      <select data-testid="colours" multiple value={colours}>
        <option value="red">Red</option>
        <option value="green">Green</option>
        <option value="blue">Blue</option>
      </select>
      <span data-testid="colours-out">{colours.value.join(",")}</span>

      <fieldset>
        <input data-testid="size-s" type="radio" name="size" value="s" checked={size} />
        <input data-testid="size-m" type="radio" name="size" value="m" checked={size} />
        <input data-testid="size-l" type="radio" name="size" value="l" checked={size} />
      </fieldset>
      <span data-testid="size-out">{size}</span>

      <fieldset>
        <input data-testid="orphan-a" type="radio" name="orphan" value="a" checked={orphan} />
        <input data-testid="orphan-b" type="radio" name="orphan" value="b" checked={orphan} />
      </fieldset>

      <input data-testid="via-value" value={viaValue.name} />
      <span data-testid="via-value-error">{viaValue.name.error}</span>
      <span data-testid="via-value-touched">{String(viaValue.name.touched)}</span>

      <input data-testid="via-bind" {...bind(viaBind.name)} />
      <span data-testid="via-bind-error">{viaBind.name.error}</span>
      <span data-testid="via-bind-touched">{String(viaBind.name.touched)}</span>

      <button type="button" data-testid="refetch" onClick={() => slow.refetch()}>
        refetch
      </button>
      <span data-testid="loading">{slow.loading}</span>
      <span data-testid="status">{slow.status}</span>
      <span data-testid="blur-sink" tabIndex={0}>
        sink
      </span>
    </section>
  );
}
