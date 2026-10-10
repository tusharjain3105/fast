// A shadcn-inspired text input.
//
// Two-way binding needs the signal on the <input> itself: a signal handed to a
// component prop arrives read-only. So bind with `<input bind:value={signal}
// className={inputClass} />`, and use <Input> when the value only flows in.
export const inputClass =
  "flex h-9 w-full rounded-md border border-border bg-transparent px-3 py-1 text-sm shadow-sm transition placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring";

export function Input(props: {
  value?: JSX.MaybeReactive<string | number>;
  placeholder?: string;
  type?: "text" | "email" | "password" | "search" | "tel" | "url" | "number";
  className?: string;
  onInput?: (e: Event) => void;
}): Node {
  return (
    <input
      type={props.type ?? "text"}
      value={props.value}
      placeholder={props.placeholder}
      onInput={props.onInput}
      className={`${inputClass} ${props.className ?? ""}`}
    />
  ) as Node;
}
