import { Show } from "@fast/core";

export interface DialogProps {
  open: JSX.MaybeReactive<boolean>;
  /** A state passed as a prop arrives read-only (docs/gaps.md), so the parent closes it. */
  onClose: () => void;
  title: string;
  children?: JSX.Children;
}

// A modal over the page. Fixed positioning escapes overflow; it is not in a <Portal> because
// handlers inside portal content do not fire (docs/gaps.md).
export function Dialog(props: DialogProps): Node {
  return (
    <Show when={props.open}>
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 p-4 sm:items-center"
          onClick={(event: MouseEvent, el: HTMLElement) => {
            if (event.target === el) props.onClose();
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="dialog-title"
            className="grid w-full max-w-md gap-4 rounded-[var(--radius-card)] bg-surface p-5 text-ink shadow-xl"
            onMount={(el: Node) => (el as HTMLElement).querySelector<HTMLElement>("button")?.focus()}
            onKeyDown={(event: KeyboardEvent) => {
              if (event.key === "Escape") props.onClose();
            }}
          >
            <h2 id="dialog-title" className="font-display text-xl font-semibold">
              {props.title}
            </h2>
            {props.children}
          </div>
        </div>
    </Show>
  ) as Node;
}
