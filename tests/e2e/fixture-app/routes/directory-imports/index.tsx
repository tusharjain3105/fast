import { Counter } from "./ui";
import { Featured } from "./ui/featured";
import { Deep } from "./ui/nested/deep";

// Directory imports in a hydrated page: ".", "..", "../" and "./ui" each reach an index file.
export const renderMode = "static";

export default function DirectoryImportsPage() {
  return (
    <section data-testid="directory-imports-page">
      <Featured />
      <Deep />
      <Counter id="dir-folder" />
    </section>
  );
}
