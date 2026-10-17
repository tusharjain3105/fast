// PRD-115: a pre-rendered page inside a group; the build nests the group layout too.
export const renderMode = "static";

export default function SignupPage() {
  return <section data-testid="group-signup-page">signup</section>;
}
