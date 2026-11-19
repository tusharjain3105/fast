// Replacing a mounted component in place (PRD-46).
//
// The swap is the easy half. The half that matters is the refusal.
//
// Signals are carried across by creation order, so if an edit added, removed or
// reordered one, the nth old value would land in a signal that means something
// else. The page would render, look correct, and hold the wrong data, and the
// developer would debug their own tooling. Every case where the order cannot be
// trusted ends in a refusal, and the caller reloads.

import { pageResultNode } from "../dom/page-result";
import {
  adoptInstance,
  buildInstance,
  forgetInstance,
  getInstances,
  type Instance,
} from "./registry";

export type RefusalReason = "no-instances" | "unswappable" | "signature-changed" | "threw";

export interface SwapOutcome {
  /** How many mounted instances were replaced. Zero when refused. */
  swapped: number;
  /** How many signals carried their value into the new instances. */
  kept?: number;
  /** Absent on success. Present, and named, on every refusal. */
  reason?: RefusalReason;
}

// A page may return a string, a number, nothing or an array (PRD-134).
type ComponentFn = (props: Record<string, unknown>) => unknown;

/**
 * Replaces every mounted instance of `componentId` with `next`.
 *
 * All or nothing. A partial swap would leave two versions of one component on
 * screen at once, which is worse than not swapping at all, because the page
 * looks plausible and only a reload gets back to a consistent state.
 */
export function swapComponent(
  componentId: string,
  next: ComponentFn,
  nextSignature: string | null,
): SwapOutcome {
  const instances = getInstances(componentId);
  if (instances.length === 0) return { swapped: 0, reason: "no-instances" };

  // The compiler could not vouch for creation order: a state() call inside a
  // branch, a loop or a nested function.
  if (nextSignature === null) return { swapped: 0, reason: "unswappable" };

  for (const instance of instances) {
    if (instance.signature !== nextSignature) {
      return { swapped: 0, reason: "signature-changed" };
    }
  }

  // Build every replacement before touching the DOM, so a component that throws
  // leaves the previous version mounted rather than half the page rebuilt.
  const built: { old: Instance; fresh: Instance; node: Node }[] = [];
  for (const instance of instances) {
    try {
      const { instance: fresh, result } = buildInstance(
        componentId,
        nextSignature,
        () => pageResultNode(next(instance.props)),
        instance.props,
      );
      built.push({ old: instance, fresh, node: result });
    } catch {
      for (const b of built) forgetInstance(b.fresh);
      return { swapped: 0, reason: "threw" };
    }
  }

  let kept = 0;
  for (const { old, fresh, node } of built) {
    // Carry the live values across. Done before insertion so the new nodes are
    // already correct when they enter the document, with no visible flash of
    // initial state.
    const count = Math.min(old.signals.length, fresh.signals.length);
    for (let i = 0; i < count; i++) {
      fresh.signals[i]!.value = old.signals[i]!.peek();
    }
    kept += count;

    const anchor = old.nodes[0];
    const parent = anchor?.parentNode ?? null;
    if (parent !== null && anchor !== undefined) {
      parent.insertBefore(node, anchor);
      for (const stale of old.nodes) parent.removeChild(stale);
    }

    forgetInstance(old);
    adoptInstance(fresh);
  }

  return { swapped: built.length, kept };
}
