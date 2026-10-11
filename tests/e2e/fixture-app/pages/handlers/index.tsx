// PRD-96 fixture: handlers reach their element through `el` and `this`, after hydration.
export default function HandlersPage() {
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
    </section>
  );
}
