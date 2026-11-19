// Answers the two queries on /shared-query; the test counts the requests in the browser.
let served = 0;

export function GET(): { name: string; n: number } {
  served += 1;
  return { name: "ann", n: served };
}
