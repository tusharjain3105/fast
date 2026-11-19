import { cx } from "../cx";

export const inputClass =
  "h-11 w-full rounded-lg border border-line bg-surface px-3 text-base text-ink placeholder:text-muted";

export function Label(props: { for: string; children?: JSX.Children; className?: string }): Node {
  return (
    <label
      for={props.for}
      className={cx("text-xs font-semibold uppercase tracking-wide text-muted", props.className)}
    >
      {props.children}
    </label>
  ) as Node;
}
