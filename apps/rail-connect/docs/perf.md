# Performance (M7)

Measured on 2026-10-31 on the full datameet network (8,697 stations, 2,210 trains with schedules, 48,427 halts), on an Apple-silicon laptop, `fast dev` unless noted. Studio Speed (`/__studio`, Speed) for pages; a timing script for the planner; `EXPLAIN QUERY PLAN` for SQL.

## Pages (Studio Speed, server time)

| Page | Mode | p50 | p75 | HTML |
|---|---|---|---|---|
| `/` | isr | 5.7 ms | 6.3 ms | 71 KB |
| `/search` NDLS to BCT | ssr | 9.1 ms | 20.9 ms | 79 KB |
| `/trains/12951` | isr | 7.5 ms | 8.8 ms | 74 KB |
| `/stations/NDLS` | static | 6.7 ms | 11.5 ms | 240 KB, now 77 KB |
| `/plan`, `/live`, `/pnr` | ssr | 6 to 7 ms | 7 to 13 ms | 66 to 68 KB |

- The station page sent its departures twice: as HTML and again in the page state. It now ships no script (`hydrate = false`), and its conditional blocks are built before the markup (docs/gaps.md). NDLS: 240 KB to 77 KB.
- Speed suggested `static` for `/pnr`; not applied, because its loader redirects the no-JS form (docs/gaps.md).

## Planner (connections, cold, median of 3)

| Pair | Before | After |
|---|---|---|
| NDLS to BCT | 132 ms | 11.5 ms |
| NDLS to MAS | 541 ms | 16.4 ms |
| HWH to SBC | 175 ms | 16.4 ms |
| ADI to PNBE | 371 ms | 15.8 ms |

Candidate generation was 95% of the time: a new `Intl.DateTimeFormat` per call to find a date in India, inside the innermost loop, and an array copied on every insert. India's offset is fixed (+05:30), so `istDayOf()` is arithmetic (tested against Intl), the boarding dates are computed once per first leg, and the index by station appends in place. Search and split stay under 1 ms; repeated plans are cached for a minute.

## SQL

Full scans found and indexed (`0013_indexes.sql`): console bookings by time, held and paying bookings, waitlisted passengers (now an index range instead of `LIKE 'WL %'`), runs by date, refunds waiting for approval, and the clock's charting query. Every console, dashboard and clock query now searches an index.

## Follow-ups

- Search results (79 KB) and the train page could drop their inline-conditional duplication the same way; left until the framework fix, since they hydrate.
