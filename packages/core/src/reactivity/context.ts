// The active effect is the re-run function of the currently executing compute().
// When state() is read inside withTracking(), it registers the active effect
// as a subscriber so it is called when the value changes.
type Effect = () => void;

let activeEffect: Effect | null = null;

// Run fn inside a tracking scope. Any state() reads inside fn will register
// effect as a subscriber. Restores the previous active effect on exit so
// nested withTracking() calls are fully isolated.
export function withTracking<T>(effect: Effect | null, fn: () => T): T {
  const previous = activeEffect;
  activeEffect = effect;
  try {
    return fn();
  } finally {
    activeEffect = previous;
  }
}

// Called by state() getter to retrieve the currently active effect, if any.
export function getActiveEffect(): Effect | null {
  return activeEffect;
}
