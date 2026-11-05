// A page without the shared query, to reach /shared-query by client navigation.
export default function SharedQueryAway(): Node {
  return (
    <a href="/shared-query" data-testid="link-shared-query">
      Shared query
    </a>
  ) as Node;
}
