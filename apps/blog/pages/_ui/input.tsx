// A shadcn-inspired Input.
export function Input(props: {
  // Mirrors what the DOM accepts, so a signal can be passed straight through
  // and the input's `type` stays within the set the element actually allows.
  value?: JSX.MaybeReactive<string | number> | undefined;
  placeholder?: string;
  type?: "text" | "email" | "password" | "search" | "url" | "tel" | "number";
  className?: string;
  onInput?: (e: Event) => void;
}): Node {
  return (
    <input
      type={props.type ?? "text"}
      value={props.value}
      placeholder={props.placeholder}
      onInput={props.onInput}
      className={`flex h-9 w-full rounded-md border border-border bg-transparent px-3 py-1 text-sm shadow-sm transition placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring ${props.className ?? ""}`}
    />
  ) as Node;
}
