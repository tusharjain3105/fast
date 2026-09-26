import { state } from "@fast/core";

// PRD-59: a multiple select bound to a non-array signal must fail loudly.
export default function BadSelect() {
  const picked = state("red");
  return (
    <select multiple value={picked}>
      <option value="red">Red</option>
    </select>
  );
}
