export default function RoutesObjectItem({ params }: { params: { id: string } }) {
  return <p data-testid="ro-item">item {params.id}</p>;
}
