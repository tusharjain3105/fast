// PRD-140: a persisted state made in another file, for the duplicate key test.
import { type State, state } from "../../../src/reactivity/state";

export function persistedElsewhere(key: string): State<number> {
  const made = state(0, { persist: key });
  // Not a tail call: JavaScriptCore drops a tail call's frame, and the test needs this file
  // in the stack.
  made.peek();
  return made;
}
