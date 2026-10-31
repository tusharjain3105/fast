import { describe, expect, it } from "bun:test";

import { bookingWindow } from "../../server/domain/tatkal";

// Journey (from origin) on 2026-11-10: Tatkal opens on 2026-11-09, 10:00 IST for AC, 11:00 non-AC.
const ist = (local: string): Date => new Date(`${local}+05:30`);

describe("bookingWindow()", () => {
  it("general quota is open any time within the ARP", () => {
    expect(
      bookingWindow({
        quota: "GN",
        cls: "SL",
        originDate: "2026-11-10",
        now: ist("2026-10-01T09:00:00"),
      }),
    ).toEqual({ open: true });
  });

  it("AC Tatkal opens at 10:00 IST the day before", () => {
    expect(
      bookingWindow({
        quota: "TQ",
        cls: "3A",
        originDate: "2026-11-10",
        now: ist("2026-11-09T09:59:00"),
      }).open,
    ).toBe(false);
    expect(
      bookingWindow({
        quota: "TQ",
        cls: "3A",
        originDate: "2026-11-10",
        now: ist("2026-11-09T10:00:00"),
      }).open,
    ).toBe(true);
  });

  it("non-AC Tatkal opens at 11:00 IST the day before, and says when", () => {
    const early = bookingWindow({
      quota: "PT",
      cls: "SL",
      originDate: "2026-11-10",
      now: ist("2026-11-09T10:30:00"),
    });
    expect(early).toEqual({ open: false, opensAt: "2026-11-09T11:00:00+05:30" });
    expect(
      bookingWindow({
        quota: "PT",
        cls: "SL",
        originDate: "2026-11-10",
        now: ist("2026-11-09T11:00:00"),
      }).open,
    ).toBe(true);
  });

  it("Tatkal two days ahead is not open yet", () => {
    expect(
      bookingWindow({
        quota: "TQ",
        cls: "2A",
        originDate: "2026-11-10",
        now: ist("2026-11-08T12:00:00"),
      }).open,
    ).toBe(false);
  });
});
