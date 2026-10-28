// Answers the polling query on /cleanup; the test counts the requests in the browser.
let polls = 0;

export function GET(): { n: number } {
  polls += 1;
  return { n: polls };
}
