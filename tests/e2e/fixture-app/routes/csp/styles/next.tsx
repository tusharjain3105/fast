// PRD-77 task 4: reached by client navigation; its stylesheet arrives as a CSS import.
import "./next.css";

export default function CspStylesNext() {
  return <p data-testid="csp-styled-next">styled by a CSS import</p>;
}
