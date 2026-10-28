// PRD-106: a page that loads an image from public/.
export default function PublicFiles() {
  return (
    <section>
      <h1>Public files</h1>
      <img data-testid="pixel" src="/images/pixel.png" alt="pixel" width="8" height="8" />
    </section>
  );
}
