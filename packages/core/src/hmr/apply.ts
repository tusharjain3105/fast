// Turning a re-imported module into swapped components (PRD-46).
//
// The dev server names the modules a change affected; the browser re-imports
// them and hands the namespace objects here. Two judgements live in this file.
//
// Which exports to try. A module exports components alongside constants, types
// and helpers, and only the compiler-tagged functions can be swapped.
//
// Whether the result is good enough to keep the page. A refusal means the swap
// could not be trusted, so the page is now running code the developer edited
// away and only a reload corrects it. A component that is simply not on screen
// is not a refusal: there is nothing stale to correct.

import { type RefusalReason, swapComponent } from "./swap";

export interface UpdateOutcome {
  /** How many mounted instances were replaced. */
  swapped: number;
  /** How many signals kept their value across the swap (PRD-85, shown by Studio). */
  kept: number;
  /** True when the caller must fall back to a full page reload. */
  reload: boolean;
  /** Why the reload is needed, when a swap refused. */
  reason?: RefusalReason;
}

type TaggedComponent = ((props: Record<string, unknown>) => Node) & {
  __fastId: string;
  __fastSig: string | null;
};

/** True when `value` is a component the compiler tagged for hot replacement. */
function isTagged(value: unknown): value is TaggedComponent {
  return typeof value === "function" && typeof (value as TaggedComponent).__fastId === "string";
}

/**
 * Every tagged component a re-imported module makes reachable.
 *
 * The compiler adds `__fastComponents` in dev because a module's namespace only
 * carries its exports, and the components a developer edits most are usually
 * declared beside the page and never exported. The namespace is still read, so
 * a module compiled without the flag, or one hand-written, still works.
 */
function componentsOf(module: Record<string, unknown>): TaggedComponent[] {
  const found: TaggedComponent[] = [];
  const registry = module.__fastComponents;
  if (registry !== null && typeof registry === "object") {
    for (const value of Object.values(registry)) {
      if (isTagged(value)) found.push(value);
    }
  }
  for (const key of Object.keys(module)) {
    const value = module[key];
    if (isTagged(value)) found.push(value);
  }
  return found;
}

/**
 * Swaps every tagged component exported by `modules`.
 *
 * Returns `reload: true` on the first refusal. Stopping there rather than
 * continuing is deliberate: once one component cannot be swapped the page is
 * going to reload anyway, and further swaps only spend work rebuilding a
 * document that is about to be thrown away.
 */
export function applyHotUpdate(modules: readonly Record<string, unknown>[]): UpdateOutcome {
  let swapped = 0;
  let kept = 0;
  let sawComponent = false;

  const seen = new Set<TaggedComponent>();

  for (const module of modules) {
    for (const exported of componentsOf(module)) {
      // The same function can arrive twice: once as a named or default export
      // and once through the compiler's registry. Swapping it a second time
      // would replace the instance that the first swap had just created.
      if (seen.has(exported)) continue;
      seen.add(exported);
      sawComponent = true;

      const outcome = swapComponent(exported.__fastId, exported, exported.__fastSig);
      if (outcome.swapped > 0) {
        swapped += outcome.swapped;
        kept += outcome.kept ?? 0;
        continue;
      }
      // Not mounted anywhere. Nothing on the page is showing the old version,
      // so there is nothing to correct.
      if (outcome.reason === "no-instances") continue;
      return { swapped, kept, reload: true, reason: outcome.reason };
    }
  }

  // Nothing changed on screen. Either the module exports no components (plain
  // helpers, whose importers are still bound to the old copy) or none of them
  // were mounted. Either way the page is still running the code that was edited
  // away, and reporting success leaves the developer looking at a stale screen
  // that claims to be current.
  if (!sawComponent || swapped === 0) return { swapped, kept, reload: true };

  return { swapped, kept, reload: false };
}
