import { flow } from "../../../src/flow";

export function defineElsewhere(name: string): void {
  flow(name, { initial: "a", states: { a: {} } });
}
