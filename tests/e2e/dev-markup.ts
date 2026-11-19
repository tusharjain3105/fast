// What fast dev adds to every page that a spec about something else must not see: PRD-85's
// source tags on each element, and the id of the trace that served the page. Same idea as
// packages/cli/tests/helpers/dev-tags.ts, for the Playwright specs. A no-op on a built app.

export function withoutDevTags(html: string): string {
  return html.replace(/ data-fast-(?:src|c)="[^"]*"/g, "");
}

/** Two responses of one page differ only in the trace each was served under. */
export function withoutTraceId(html: string): string {
  return html.replace(/(<meta name="fast-trace" content=")[^"]*"/g, '$1TRACE"');
}
