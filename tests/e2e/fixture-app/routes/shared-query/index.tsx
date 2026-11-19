import { compute, query } from "@fast/core";

// PRD-139: two components ask for the same data under one key and make one request.
// The getter is one function, so the two call sites never trip the dev warning.
async function loadMe(signal: AbortSignal): Promise<{ name: string; n: number } | null> {
  // Component queries are not awaited on the server: the browser fetches.
  if (typeof window === "undefined") return null;
  const res = await fetch("/shared-query/me", { signal, headers: { Accept: "application/json" } });
  return (await res.json()) as { name: string; n: number };
}

function show(me: { name: string; n: number } | null): string {
  return me === null ? "loading" : `${me.name} #${me.n}`;
}

function Header(): Node {
  const me = query(loadMe, { key: "shared-me" });
  return (<p data-testid="header-me">{compute(() => show(me.data.value))}</p>) as Node;
}

function Sidebar(): Node {
  const me = query(loadMe, { key: "shared-me" });
  return (
    <aside>
      <p data-testid="sidebar-me">{compute(() => show(me.data.value))}</p>
      <button type="button" data-testid="refetch-me" onClick={() => me.refetch()}>
        Refetch
      </button>
    </aside>
  ) as Node;
}

export default function SharedQueryPage(): Node {
  return (
    <section>
      <Header />
      <Sidebar />
    </section>
  ) as Node;
}
