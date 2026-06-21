// E2E fixture layout — mounts once and must STAY mounted across SPA navigation.
// The data-layout-instance marker lets the lifecycle spec prove the layout was
// not torn down/remounted when navigating between pages.
export default function RootLayout({ children }: { children?: Node }) {
  return (
    <div data-testid="layout" style={{ fontFamily: "system-ui, sans-serif" }}>
      <nav data-testid="nav" style={{ display: "flex", gap: "1rem", padding: "0.5rem" }}>
        <a href="/" data-testid="link-home">
          Home
        </a>
        <a href="/user/2" data-testid="link-user">
          User 2
        </a>
      </nav>
      <main>{children}</main>
    </div>
  );
}
