// PRD-114: optional-chain reads and truthiness tests over local and imported
// reactive roots.
import { compute, Show, state, store } from "@fast/core";

import { profile } from "../../stores/auth-preset.store";

export default function OptionalChainPage() {
  const mode = state<null | "a" | "b">(null);
  const preset = compute(() =>
    mode.value === null ? null : { heading: `Heading ${mode.value}`, href: `/${mode.value}` },
  );
  const local = store<{ user: { name: string } | null; list: string[] | null }>({
    user: null,
    list: null,
  });

  return (
    <section data-testid="optional-chain-page">
      <button data-testid="local-a" onClick={() => (mode.value = "a")}>
        a
      </button>
      <button data-testid="local-b" onClick={() => (mode.value = "b")}>
        b
      </button>
      <button data-testid="local-none" onClick={() => (mode.value = null)}>
        none
      </button>
      <button
        data-testid="store-fill"
        onClick={() => {
          local.user = { name: "Ada" };
          local.list = ["first"];
          profile.user = { name: "Grace" };
        }}
      >
        fill
      </button>

      <p data-testid="local-heading">{preset.value?.heading}</p>
      <p data-testid="local-heading-chain">{preset?.value?.heading}</p>
      <a data-testid="local-link" href={preset.value?.href}>
        link
      </a>
      <Show when={!!preset}>
        <p data-testid="local-shown">shown</p>
      </Show>
      <p data-testid="local-not">{String(!mode)}</p>
      <p data-testid="local-and">{mode && <b>picked</b>}</p>

      <p data-testid="store-name">{local.user?.name}</p>
      <p data-testid="store-first">{local.list?.[0]}</p>
      <p data-testid="imported-store-name">{profile.user?.name}</p>
    </section>
  );
}
