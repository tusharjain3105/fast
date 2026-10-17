// PRD-115: the other group's layout. Moving from (auth) to (app) swaps it in.
export default function AppLayout({ children }: { children?: Node }) {
  return (
    <div data-testid="app-layout">
      <a href="/groups/login" data-testid="link-group-login">
        login
      </a>
      {children}
    </div>
  );
}
