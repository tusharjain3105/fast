// PRD-93: hash links scroll to their target, on this page and from another page.
export default function HashPage() {
  return (
    <div data-testid="hash-page">
      <a href="#first" data-testid="hash-link-first">
        First
      </a>{" "}
      <a href="/hash#second" data-testid="hash-link-second">
        Second
      </a>{" "}
      <a href="/hash/other#deep" data-testid="hash-link-other">
        Other page, deep
      </a>{" "}
      <a href="/hash/server#second" data-testid="hash-link-server">
        Server page, second
      </a>{" "}
      <a href="/hash/loaded#second" data-testid="hash-link-loaded">
        Loader page, second
      </a>
      <section style={{ height: "2000px" }} />
      <h2 id="first" data-testid="hash-first">
        First
      </h2>
      <section style={{ height: "2000px" }} />
      <h2 id="second" data-testid="hash-second">
        Second
      </h2>
      <section style={{ height: "2000px" }} />
    </div>
  );
}
