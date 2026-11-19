# Visual identity: "departure board"

Picked by Claude on 2026-10-30 while the owner was away (both directions: https://claude.ai/artifact/665EW37eArVqTMe9ngkPrt).

- Search results are a timetable, so the identity reads like one: condensed station-board type (Barlow Condensed) for train numbers, times, station codes and route headings; Hind for body text (an Indian foundry face that also covers Devanagari for a later Hindi UI); JetBrains Mono for PNRs and codes.
- IR navy (`primary`) for the header band and primary actions. Amber (`accent`) is rare: the brand mark, the current step, a highlighted fastest train. Never body text.
- Status colours are fixed meaning: CNF green, RAC amber, WL red, REGRET grey. Class colours are a fixed categorical set used only on class chips.
- Both themes are designed: dark is a deep navy-black, not inverted grey; status colours lift in dark for contrast.
- Times and fares always use `tabular-nums`. Cards: 12px radius, 1px line, no shadows except overlays.
- Motion: one signature moment, the running-status line moving along the route. Everything else is instant.

Tokens live in `routes/global.css` (`@theme` and `html[data-theme="dark"]`).
