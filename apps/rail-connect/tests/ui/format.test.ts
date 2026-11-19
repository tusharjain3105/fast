import { describe, expect, it } from "bun:test";

import { dayLabel, formatDate, formatDuration, formatMinutes, formatRupees } from "../../ui/format";

describe("format: times", () => {
  it("formatMinutes: minutes from midnight as HH:MM", () => {
    expect(formatMinutes(1000)).toBe("16:40");
    expect(formatMinutes(0)).toBe("00:00");
    expect(formatMinutes(1439)).toBe("23:59");
  });

  it("formatDuration: hours and minutes, dropping empty parts", () => {
    expect(formatDuration(950)).toBe("15h 50m");
    expect(formatDuration(120)).toBe("2h");
    expect(formatDuration(45)).toBe("45m");
    expect(formatDuration(0)).toBe("0m");
  });

  it("dayLabel: nothing on day 1, +N day after", () => {
    expect(dayLabel(1)).toBe("");
    expect(dayLabel(2)).toBe("+1 day");
    expect(dayLabel(3)).toBe("+2 days");
  });
});

describe("format: money and dates", () => {
  it("formatRupees: paise to rupees with Indian grouping", () => {
    expect(formatRupees(123400)).toBe("₹1,234");
    expect(formatRupees(12345600)).toBe("₹1,23,456");
    expect(formatRupees(0)).toBe("₹0");
  });

  it("formatDate: weekday, day and month", () => {
    expect(formatDate("2026-10-30")).toBe("Fri, 30 Oct");
    expect(formatDate("2027-01-01")).toBe("Fri, 1 Jan");
  });
});
