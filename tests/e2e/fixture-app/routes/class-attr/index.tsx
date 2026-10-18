// PRD-120: class behaves like className, and both on one element are joined.
import { state } from "@fast/core";

export default function ClassAttrPage() {
  const on = state(false);

  return (
    <section data-testid="class-attr-page">
      <button data-testid="toggle" onClick={() => (on.value = !on.value)}>
        toggle
      </button>
      <p data-testid="reactive-class" class={on.value ? "on" : "off"}>
        class
      </p>
      <p data-testid="both" class={on.value ? "on" : "off"} className="base">
        both
      </p>
      <svg data-testid="svg" class={on.value ? "on" : "off"} width="8" height="8">
        <rect data-testid="svg-class-name" className={on.value ? "on" : "off"} />
      </svg>
    </section>
  );
}
