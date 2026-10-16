// PRD-112: bind: on sources imported through a barrel: a store member, a state()
// and a form() field.
import { compute } from "@fast/core";

import { globalStore, nickname, signup } from "../../stores";

export default function SharedStorePage() {
  return (
    <section data-testid="shared-store-page">
      <input data-testid="page-search" bind:value={globalStore.search} />
      <p data-testid="page-search-out">{compute(() => globalStore.search)}</p>

      <input data-testid="nickname" bind:value={nickname} />
      <p data-testid="nickname-out">{nickname.value}</p>

      <input data-testid="terms" type="checkbox" bind:checked={signup.terms} />
      <p data-testid="terms-out">{compute(() => String(signup.terms.value))}</p>
    </section>
  );
}
