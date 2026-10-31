import { cx } from "../cx";

export type SeatStatus = "AVAILABLE" | "CNF" | "RAC" | "WL" | "REGRET";

const TONES: Record<SeatStatus, string> = {
  AVAILABLE: "text-cnf",
  CNF: "text-cnf",
  RAC: "text-rac",
  WL: "text-wl",
  REGRET: "text-regret",
};

export function StatusPill(props: { status: SeatStatus; label: string; className?: string }): Node {
  return (
    <span className={cx("tabular font-semibold", TONES[props.status], props.className)}>
      {props.label}
    </span>
  ) as Node;
}
