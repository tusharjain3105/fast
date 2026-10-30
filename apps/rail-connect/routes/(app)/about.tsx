export const title = "About";
export const renderMode = "static";
// Pure content: no client script at all.
export const hydrate = false;

export default function About(): Node {
  return (
    <article className="grid max-w-3xl gap-4">
      <h1 className="font-display text-3xl font-bold">About rail-connect</h1>
      <p>
        rail-connect is a practice project: an Indian railway booking app built on the Fast web
        framework. It is not affiliated with Indian Railways or IRCTC.
      </p>
      <h2 id="data" className="font-display text-xl font-semibold">
        Data sources
      </h2>
      <ul className="list-disc space-y-1 pl-5">
        <li>
          Stations, trains and schedules: the datameet railways dataset (CC0), collected around
          2016. Times and stops may differ from today's timetable.
        </li>
        <li>
          Seat inventory, bookings and PNRs are this app's own data. Payments are simulated; no
          money moves.
        </li>
        <li>
          Running status is simulated, because Indian Railways publishes no public API for it.
        </li>
      </ul>
    </article>
  );
}
