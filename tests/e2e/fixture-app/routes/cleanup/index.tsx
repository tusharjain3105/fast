import { compute, query, Show, state } from "@fast/core";

// PRD-141: a polling query inside a branch stops its requests when the branch closes.
// `tick` lives for the page and keeps ticking; only the query reading it goes.
const tick = state(0);

function Poller(): Node {
  const polls = query(async (signal) => {
    void tick.value;
    if (typeof window === "undefined") return 0;
    const res = await fetch("/cleanup/poll", { signal });
    return ((await res.json()) as { n: number }).n;
  });
  return (<p data-testid="poller">polled {compute(() => String(polls.data.value ?? 0))}</p>) as Node;
}

export default function CleanupPage(): Node {
  const open = state(true);
  let timer: ReturnType<typeof setInterval> | undefined;
  return (
    <section
      onMount={() => {
        timer = setInterval(() => tick.value++, 100);
      }}
      onUnmount={() => clearInterval(timer)}
    >
      <p data-testid="ticks">{tick}</p>
      <button type="button" data-testid="toggle-poller" onClick={() => (open.value = !open.value)}>
        Toggle poller
      </button>
      <Show when={open}>
        <Poller />
      </Show>
    </section>
  ) as Node;
}
