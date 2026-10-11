// PRD-81: a route behind its own middleware, called from Studio's Playground.
export function GET() {
  return { ok: true, through: "middleware" };
}
