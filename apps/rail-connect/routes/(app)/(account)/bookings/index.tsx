import { Card } from "../../../../ui/primitives";

export const title = "My bookings";

export default function Bookings(): Node {
  return (
    <div className="grid gap-4">
      <h1 className="font-display text-3xl font-bold">My bookings</h1>
      <Card className="p-6 text-center text-muted">
        No bookings yet. Search for a train to book one.
      </Card>
    </div>
  );
}
