// A nested layout inside the swapped branch: its Outlet and page render too.
export default function ServerAuthShowInnerLayout({ children }: { children?: Node }) {
  return <div data-testid="show-inner-layout">{children}</div>;
}
