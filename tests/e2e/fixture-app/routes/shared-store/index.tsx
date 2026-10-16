// PRD-112: bind: and plain reads on sources imported through a barrel: a store
// member, a state(), a compute() and a form() field, plus a plain constant.
import { globalStore, nickname, shout, signup, title } from "../../stores";

export default function SharedStorePage() {
  return (
    <section data-testid="shared-store-page">
      <h2 data-testid="title">{title.text}</h2>

      <input data-testid="page-search" bind:value={globalStore.search} />
      <p data-testid="page-search-out">{globalStore.search}</p>

      <input data-testid="nickname" bind:value={nickname} />
      <p data-testid="nickname-out">{nickname}</p>
      <p data-testid="shout-out">{shout}</p>

      <input data-testid="terms" type="checkbox" bind:checked={signup.terms} />
      <p data-testid="terms-out">{String(signup.terms.value)}</p>
    </section>
  );
}
