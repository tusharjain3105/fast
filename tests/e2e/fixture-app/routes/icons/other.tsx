// PRD-131: reached by client navigation, so its icon is built in the browser.
import { Star } from "~icons/lucide";

export default function IconsOtherPage() {
  return (
    <section data-testid="icons-other-page">
      <Star data-testid="icon-star" class="star" />
      <a href="/icons" data-testid="icons-link-back">
        back
      </a>
    </section>
  );
}
