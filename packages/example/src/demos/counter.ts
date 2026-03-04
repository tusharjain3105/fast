import { _setSSR, batch, state, withTracking } from "@fast/core";

export function runCounterDemo(): void {
  // Enable browser mode — tracking contexts are active
  _setSSR(false);

  const counter = state(0);

  // --- basic read/write ---
  console.assert(counter.value === 0, "[counter] initial value should be 0");

  counter.value = 5;
  console.assert(counter.value === 5, "[counter] value should be 5 after write");
  console.log("[counter] read/write OK");

  // --- withTracking registers effect ---
  let effectRuns = 0;
  withTracking(
    () => {
      effectRuns++;
      console.log(`[counter] effect fired — value is ${counter.value}`);
    },
    () => {
      counter.value; // read to register dependency
    },
  );

  counter.value = 6;
  console.assert(effectRuns === 1, "[counter] effect should have run once after mutation");
  console.log("[counter] withTracking OK");

  // --- batch coalesces multiple writes into one notification ---
  let batchRuns = 0;
  withTracking(
    () => {
      batchRuns++;
    },
    () => {
      counter.value; // register dependency
    },
  );

  batch(() => {
    counter.value = 10;
    counter.value = 11;
    counter.value = 12;
  });

  console.assert(batchRuns === 1, "[counter] batch should produce exactly one notification");
  console.assert(counter.value === 12, "[counter] value after batch should be 12");
  console.log(`[counter] batch OK — 3 writes → 1 notification, final value: ${counter.value}`);

  // --- same-value write does not notify ---
  let sameValueRuns = 0;
  withTracking(
    () => {
      sameValueRuns++;
    },
    () => {
      counter.value;
    },
  );

  counter.value = 12; // same as current
  console.assert(sameValueRuns === 0, "[counter] same-value write should not notify");
  console.log("[counter] same-value skip OK");
}
