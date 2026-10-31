import { appConfig } from "../../configs/app.config";
import { railConfig } from "../../configs/rail.config";
import { addDays, todayInIndia } from "../../server/domain/dates";
import { Card } from "../../ui/primitives";
import { RecentSearches } from "../../ui/rail/recent-searches";
import { SearchForm } from "../../ui/rail/search-form";

export const title = "Book Indian train tickets";
// The date field's default and limits move at midnight IST; five minutes of staleness is fine.
export const renderMode = "isr";
export const revalidate = 300;

const POPULAR: { from: string; to: string; label: string }[] = [
  { from: "NDLS", to: "BCT", label: "New Delhi to Mumbai Central" },
  { from: "NDLS", to: "HWH", label: "New Delhi to Howrah" },
  { from: "SBC", to: "MAS", label: "Bengaluru to Chennai" },
  { from: "CSTM", to: "PUNE", label: "Mumbai CSMT to Pune" },
  { from: "SC", to: "SBC", label: "Secunderabad to Bengaluru" },
  { from: "ADI", to: "BCT", label: "Ahmedabad to Mumbai Central" },
];

export default function Home(): Node {
  const today = todayInIndia();
  const tomorrow = addDays(today, 1);
  return (
    <div className="grid gap-8">
      <section className="grid gap-5">
        <div className="grid gap-1">
          <h1 className="font-display text-4xl font-bold tracking-tight md:text-5xl">
            {appConfig.brand.tagline}
          </h1>
          <p className="text-muted">
            Search direct trains, or let the planner find splits and connections when they are full.
          </p>
        </div>
        <Card className="p-4 md:p-6">
          <SearchForm
            date={tomorrow}
            minDate={today}
            maxDate={addDays(today, railConfig.arpDays)}
          />
        </Card>
        <RecentSearches />
      </section>
      <section className="grid gap-3" aria-labelledby="popular-heading">
        <h2 id="popular-heading" className="font-display text-xl font-semibold">
          Popular routes
        </h2>
        <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {POPULAR.map((route) => (
            <li>
              <a
                href={`/search?from=${route.from}&to=${route.to}&date=${tomorrow}`}
                className="flex items-center justify-between rounded-lg border border-line bg-surface px-4 py-3 hover:border-primary"
              >
                <span className="font-display text-lg font-semibold">
                  {route.from} <span className="text-muted">→</span> {route.to}
                </span>
                <span className="text-sm text-muted">{route.label}</span>
              </a>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
