import { cx } from "../cx";

type Variant = "primary" | "secondary" | "ghost" | "danger";
type Size = "sm" | "md" | "lg";

const VARIANTS: Record<Variant, string> = {
  primary: "bg-primary text-primary-ink hover:brightness-125",
  secondary: "border border-line bg-surface text-ink hover:bg-sunken",
  ghost: "bg-transparent text-ink hover:bg-sunken",
  danger: "bg-wl text-white hover:brightness-110",
};

const SIZES: Record<Size, string> = {
  sm: "h-8 px-3 text-sm",
  md: "h-10 px-4 text-sm",
  lg: "h-12 px-6 text-base",
};

export interface ButtonProps {
  children?: JSX.Children;
  variant?: Variant;
  size?: Size;
  type?: "button" | "submit";
  disabled?: JSX.MaybeReactive<boolean>;
  className?: string;
  "aria-label"?: JSX.MaybeReactive<string>;
  "data-testid"?: string;
  onClick?: (event: Event) => void;
}

export function Button(props: ButtonProps): Node {
  return (
    <button
      type={props.type ?? "button"}
      disabled={props.disabled}
      aria-label={props["aria-label"]}
      data-testid={props["data-testid"]}
      onClick={props.onClick}
      className={cx(
        "inline-flex items-center justify-center gap-2 rounded-lg font-semibold transition",
        "disabled:pointer-events-none disabled:opacity-50",
        VARIANTS[props.variant ?? "primary"],
        SIZES[props.size ?? "md"],
        props.className,
      )}
    >
      {props.children}
    </button>
  ) as Node;
}
