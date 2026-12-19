// A shadcn-inspired Card. Compose Card + CardTitle + CardBody.
export function Card(props: { children?: JSX.Children; className?: string }): Node {
  return (
    <div
      className={`rounded-card border border-border bg-card text-card-foreground shadow-sm ${props.className ?? ""}`}
    >
      {props.children}
    </div>
  ) as Node;
}

export function CardTitle(props: { children?: JSX.Children }): Node {
  return (
    <h3 className="px-6 pt-6 text-lg font-semibold tracking-tight">{props.children}</h3>
  ) as Node;
}

export function CardBody(props: { children?: JSX.Children }): Node {
  return (<div className="p-6">{props.children}</div>) as Node;
}
