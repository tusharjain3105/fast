import "../helpers/db";
import { describe, expect, it } from "bun:test";

import { bookingOf, call, user } from "../helpers/rpc";

const MODULE = "server/booking.server.ts";
const owner = user("passenger");
const stranger = user("passenger");
const operator = user("operator", "WR");
const pnr = bookingOf(owner, "6400000001");

describe("holdBooking() and holdTrip()", () => {
  it("refuse nobody signed in before reading anything else", async () => {
    const hold = {
      train: "12951",
      date: "2027-06-01",
      from: "BCT",
      to: "NDLS",
      cls: "3A",
      quota: "GN",
      passengers: [{ name: "Some One", age: 30, gender: "F", berthPref: "any" }],
    };
    expect((await call(MODULE, "holdBooking", [hold])).error).toBe("Sign in to book.");
    const trip = {
      legs: [
        { train: "12951", date: "2027-06-01", from: "BCT", to: "BRC" },
        { train: "12951", date: "2027-06-01", from: "BRC", to: "NDLS" },
      ],
      cls: "3A",
      quota: "GN",
      passengers: hold.passengers,
    };
    expect((await call(MODULE, "holdTrip", [trip])).error).toBe("Sign in to book.");
  });
});

describe("myBooking() and refundPreview()", () => {
  it("answer only the passenger who booked; staff read bookings in the console instead", async () => {
    expect((await call(MODULE, "myBooking", [pnr], { as: owner })).ok).toBe(true);
    for (const other of [stranger, operator]) {
      expect((await call(MODULE, "myBooking", [pnr], { as: other })).error).toBe(
        "No such booking.",
      );
      expect((await call(MODULE, "refundPreview", [pnr, [1]], { as: other })).error).toBe(
        "No such booking.",
      );
    }
    expect((await call(MODULE, "myBooking", [pnr])).error).toBe("Sign in to see your booking.");
  });
});

describe("myTrip()", () => {
  it("is refused to others", async () => {
    expect(
      (await call(MODULE, "myTrip", ["trip_0123456789abcdef"], { as: stranger })).error,
    ).toBe("No such trip.");
    expect((await call(MODULE, "myTrip", ["trip_0123456789abcdef"])).error).toBe(
      "Sign in to see your trip.",
    );
  });
});

