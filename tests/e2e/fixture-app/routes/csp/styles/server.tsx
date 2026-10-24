// PRD-77 task 4: reached by server navigation (a partial); its stylesheet arrives as a CSS import.
import "./server.css";

export const navigation = "server";

export default function CspStylesServer() {
  return <p data-testid="csp-styled-server">styled after a partial</p>;
}
