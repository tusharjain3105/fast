import { _reinitUrlStore, _setSSR, navigate, setActivePattern, url } from "@fast/core";

export function runRouterUrlDemo() {
  // For demo purposes, we run in client environment and reset the store
  _setSSR(false);
  _reinitUrlStore();

  console.log("--- Initial URL State ---");
  if (typeof window !== "undefined") {
    // Mock initial URL for happy-dom
    window.location.href = "http://localhost/products/123?sort=asc#reviews";
    window.dispatchEvent(new Event("popstate"));
  }

  console.log(`href:     ${url.href}`);
  console.log(`pathname: ${url.pathname}`);
  console.log(`hash:     ${url.hash}`);
  console.log(`query:    ${JSON.stringify(url.query)}`);

  console.assert(url.pathname === "/products/123", "Pathname computes correctly");
  console.assert(url.hash === "#reviews", "Hash computes correctly");
  console.assert(url.query.sort === "asc", "Query computes correctly");

  console.log("\n--- Pattern Matching ---");
  // Simulate the Router matching a pattern
  setActivePattern("/products/:id");
  console.log(`params:   ${JSON.stringify(url.params)}`);
  console.assert(url.params.id === "123", "Pattern matching extracts :id");

  console.log("\n--- Navigation ---");
  console.log(`pending before navigate: ${url.pending}`);
  console.assert(url.pending === false, "Not pending initially");

  navigate("http://localhost/about");

  // Synchronous state immediately after calling navigate()
  console.log(`pending during navigate: ${url.pending}`);
  console.log(`from: ${url.from}, to: ${url.to}`);
  console.assert(url.pending === true, "Navigation is pending");
  console.assert(url.from === "http://localhost/products/123?sort=asc#reviews", "from is set");
  console.assert(url.to === "http://localhost/about", "to is set");

  // In a real browser, Promise resolution completes the navigation
  Promise.resolve().then(() => {
    console.log("\n--- Navigation Complete ---");
    console.log(`href:     ${url.href}`);
    console.log(`pathname: ${url.pathname}`);
    console.log(`pending after navigate:  ${url.pending}`);

    console.assert(url.href === "http://localhost/about", "href is updated");
    console.assert(url.pathname === "/about", "pathname updates reactively");
    console.assert(url.pending === false, "Navigation is complete");
    console.assert(url.from === null, "from is cleared");
    console.assert(url.to === null, "to is cleared");

    // Pattern params should clear if the pathname no longer matches
    console.assert(Object.keys(url.params).length === 0, "Params cleared on mismatch");
  });
}
