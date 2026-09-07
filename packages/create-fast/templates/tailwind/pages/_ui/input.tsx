// A shadcn-inspired Input.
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
      className={`flex h-9 w-full rounded-md border border-border bg-transparent px-3 py-1 text-sm shadow-sm transition placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring ${props.className ?? ""}`}
    />
  ) as Node;
}
