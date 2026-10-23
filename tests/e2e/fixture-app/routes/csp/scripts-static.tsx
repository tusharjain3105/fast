// PRD-77: a <script src> written in JSX on this origin runs under the strict CSP;
// an inline <script> body written in JSX stays blocked.
export const renderMode = "static";

export default function CspScriptsStatic() {
  return (
    <section data-testid="csp-scripts">
      <script src="/csp-app.js"></script>
      <script>{"window.cspInlineRan = true"}</script>
    </section>
  );
}
