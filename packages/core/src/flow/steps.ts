// PRD-150 FR7, `urls: true`: each step of a flow has a path under its page (`/login/otp`).
// The server renders the page's route for `<page>/<step>` and marks the request with the
// step; use() checks it against the run and redirects to the current one. A request no
// flow claimed is a 404. Server code only.

const marks = new WeakMap<Request, { base: string; step: string; claimed: boolean }>();

/** The server matched `request` to a page through its last segment, `step`. */
export function _markFlowStep(request: Request, base: string, step: string): void {
  marks.set(request, { base, step, claimed: false });
}

/** Whether a flow with `urls` answered for the step `_markFlowStep()` recorded. */
export function _flowStepClaimed(request: Request): boolean {
  return marks.get(request)?.claimed ?? false;
}

/** The step a request was matched with, claimed by the flow page that reads it. */
export function claimFlowStep(request: Request): { base: string; step: string } | null {
  const mark = marks.get(request);
  if (!mark) return null;
  mark.claimed = true;
  return { base: mark.base, step: mark.step };
}

const titles = new WeakMap<Request, string>();

/** A flow step's own title for this request's page: the document title uses it. */
export function noteFlowTitle(request: Request, title: string): void {
  titles.set(request, title);
}

/** The title a flow step set for the page `request` renders, if any. */
export function _flowPageTitle(request: Request): string | undefined {
  return titles.get(request);
}
