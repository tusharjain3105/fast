// The client entry of a one-component counter app, the smallest real Fast client.
import { bootstrap, compute, h, state } from "@fast/core/client";

function Counter(): Node {
  const count = state(0);
  return h(
    "main",
    null,
    h("button", { onClick: () => (count.value += 1) }, "+"),
    h(
      "output",
      null,
      compute(() => `Count: ${count.value}`),
    ),
  );
}

bootstrap(Counter);
