import { _setSSR, store, withTracking } from "@fast/core";

export function runTodoListDemo(): void {
  _setSSR(false);

  const list = store(["buy milk", "write tests", "ship it"]);

  // --- initial read ---
  console.assert(list[0] === "buy milk", "[todo-list] list[0] should be 'buy milk'");
  console.assert(list.length === 3, "[todo-list] initial length should be 3");
  console.log("[todo-list] initial read OK");

  // --- index-level isolation: list[0] change must not fire list[1] observer ---
  let index0Runs = 0;
  let index1Runs = 0;
  let lengthRuns = 0;

  withTracking(
    () => {
      index0Runs++;
    },
    () => {
      list[0];
    },
  );
  withTracking(
    () => {
      index1Runs++;
    },
    () => {
      list[1];
    },
  );
  withTracking(
    () => {
      lengthRuns++;
    },
    () => {
      list.length;
    },
  );

  list[0] = "buy oat milk";
  console.assert(index0Runs === 1, "[todo-list] index 0 observer should fire");
  console.assert(index1Runs === 0, "[todo-list] index 1 observer must NOT fire on list[0] change");
  console.assert(lengthRuns === 0, "[todo-list] length observer must NOT fire — length unchanged");
  console.log("[todo-list] index isolation OK");

  // --- push() grows the array and notifies length ---
  list.push("review PR");
  console.assert(list.length === 4, "[todo-list] length should be 4 after push");
  console.assert(lengthRuns >= 1, "[todo-list] length observer should fire after push");
  console.log(`[todo-list] push OK — length: ${list.length}`);

  // --- pop() shrinks the array and notifies length ---
  const prevLengthRuns = lengthRuns;
  list.pop();
  console.assert(list.length === 3, "[todo-list] length should be 3 after pop");
  console.assert(lengthRuns > prevLengthRuns, "[todo-list] length observer should fire after pop");
  console.log(`[todo-list] pop OK — length: ${list.length}`);

  // --- iterating the list tracks each index ---
  const collected: string[] = [];
  let iterRuns = 0;

  withTracking(
    () => {
      iterRuns++;
      collected.length = 0;
      for (const item of list) collected.push(item);
    },
    () => {
      for (const item of list) collected.push(item);
    },
  );

  list[0] = "buy coffee";
  console.assert(iterRuns >= 1, "[todo-list] iteration observer should fire on index 0 change");
  console.log(`[todo-list] iteration tracking OK — collected: ${collected.join(", ")}`);
}
