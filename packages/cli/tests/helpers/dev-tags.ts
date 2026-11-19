// Dev pages carry PRD-85's source tags on every element; a test about something
// else compares the markup without them.
export function withoutDevTags(html: string): string {
  return html.replace(/ data-fast-(?:src|c)="[^"]*"/g, "");
}
