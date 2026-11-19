import type { ClassCode } from "../../configs/rail.config";
import { cx } from "../cx";

const COLORS: Record<ClassCode, string> = {
  "1A": "text-class-1a",
  "2A": "text-class-2a",
  "3A": "text-class-3a",
  "3E": "text-class-3e",
  SL: "text-class-sl",
  CC: "text-class-cc",
  EC: "text-class-ec",
  "2S": "text-class-2s",
};

export function ClassChip(props: { cls: ClassCode; className?: string }): Node {
  return (
    <span
      className={cx(
        "inline-flex h-6 min-w-9 items-center justify-center rounded border border-current px-1.5",
        "font-display text-sm font-semibold",
        COLORS[props.cls],
        props.className,
      )}
    >
      {props.cls}
    </span>
  ) as Node;
}
