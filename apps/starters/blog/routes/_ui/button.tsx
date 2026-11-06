// A shadcn-inspired Button - a Fast component (runs once; reactive children update
// in place). Styled with the Tailwind theme tokens defined in routes/global.css.
type Variant = "default" | "outline" | "ghost";

const VARIANTS: Record<Variant, string> = {
  default: "bg-primary text-primary-foreground hover:opacity-90",
  outline: "border border-border bg-transparent hover:bg-muted",
  ghost: "bg-transparent hover:bg-muted",
};

export function Button(props: {
  children?: JSX.Children;
  variant?: Variant;
  className?: string;
  type?: "button" | "submit";
  /** Posted with the form as name=value when this button submits it. */
  name?: string;
  value?: string;
  disabled?: JSX.MaybeReactive<boolean>;
  onClick?: (e: Event) => void;
  "data-testid"?: string;
}): Node {
  const variant = props.variant ?? "default";
  return (
    <button
      type={props.type ?? "button"}
      name={props.name}
      value={props.value}
      disabled={props.disabled}
      onClick={props.onClick}
      data-testid={props["data-testid"]}
      className={`inline-flex items-center justify-center rounded-md px-4 py-2 text-sm font-medium transition focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-2 disabled:pointer-events-none disabled:opacity-50 ${VARIANTS[variant]} ${props.className ?? ""}`}
    >
      {props.children}
    </button>
  ) as Node;
}
