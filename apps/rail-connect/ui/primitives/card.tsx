import { cx } from "../cx";

export function Card(props: {
  children?: JSX.Children;
  className?: string;
  "data-testid"?: string;
}): Node {
  return (
    <div
      data-testid={props["data-testid"]}
      className={cx("rounded-[var(--radius-card)] border border-line bg-surface", props.className)}
    >
      {props.children}
    </div>
  ) as Node;
}

export function Skeleton(props: { className?: string }): Node {
  return (
    <div aria-hidden="true" className={cx("animate-pulse rounded-md bg-sunken", props.className)} />
  ) as Node;
}
