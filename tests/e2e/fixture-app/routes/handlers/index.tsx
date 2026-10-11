import { compute, state } from "@fast/core";

// PRD-96 fixture: handlers reach their element through `el` and `this`, and
// nested delegated handlers bubble, after hydration.
export default function HandlersPage() {
  const log = state<string[]>([]);
  return (
    <section data-testid="handlers-page" style={{ padding: "1rem" }}>
      <div data-testid="menu" onClickOutside={(_event, el) => (el.hidden = true)}>
        <button type="button" data-testid="menu-item">
          inside the menu
        </button>
      </div>
      <button type="button" data-testid="outside">
        outside
      </button>

      <button
        type="button"
        data-testid="self"
        onClick={function (event, el) {
          el.dataset.same = String(this === el && event.currentTarget === el);
        }}
      >
        self
      </button>

      <div data-testid="card" onClick={() => (log.value = [...log.value, "card"])}>
        <button
          type="button"
          data-testid="nested"
          onClick={() => (log.value = [...log.value, "button"])}
        >
          nested
        </button>
        <button
          type="button"
          data-testid="stopped"
          onClick={(event) => {
            event.stopPropagation();
            log.value = [...log.value, "stopped"];
          }}
        >
          stopped
        </button>
      </div>
      <span data-testid="log">{compute(() => log.value.join(","))}</span>
    </section>
  );
}
