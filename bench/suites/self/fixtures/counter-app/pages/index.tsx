import { state } from "@fast/core";

export default function Counter() {
  const count = state(0);
  return (
    <main>
      <button onClick={() => count.value++}>+</button>
      <output>Count: {count.value}</output>
    </main>
  );
}
