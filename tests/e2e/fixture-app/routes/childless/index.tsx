import { Show, state } from "@fast/core";

// A component given no children sees `children` undefined: on the server, under
// `fast dev` (jsxDEV) and in a production client bundle (jsx) alike.
function Box(props: { children?: unknown; testid: string }): Node {
  const seen =
    props.children === undefined
      ? "undefined"
      : Array.isArray(props.children)
        ? `array:${props.children.length}`
        : typeof props.children;
  return (<p data-testid={props.testid}>{seen}</p>) as Node;
}

export default function ChildlessPage(): Node {
  const open = state(false);
  return (
    <section>
      <Box testid="childless-server" />
      <button type="button" data-testid="childless-open" onClick={() => (open.value = true)}>
        Open
      </button>
      <Show when={open}>
        <Box testid="childless-client" />
      </Show>
    </section>
  ) as Node;
}
