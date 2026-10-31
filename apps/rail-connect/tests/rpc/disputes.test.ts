import "../helpers/db";
import { beforeAll, describe, expect, it } from "bun:test";

import { bookingOf, call, user } from "../helpers/rpc";

const MODULE = "server/disputes.server.ts";
let owner = 0;
let stranger = 0;
let wrOperator = 0;
let nrOperator = 0;
let disputeId = "";

beforeAll(async () => {
  owner = user("passenger");
  stranger = user("passenger");
  wrOperator = user("operator", "WR");
  nrOperator = user("operator", "NR");
  const pnr = bookingOf(owner, "6300000001");
  const raised = await call<{ id: string }>(
    MODULE,
    "raiseDispute",
    [{ pnr, category: "service", text: "The coach lights did not work." }],
    { as: owner },
  );
  expect(raised.status).toBe(200);
  disputeId = raised.value?.id ?? "";
});

describe("raiseDispute()", () => {
  it("refuses nobody signed in and someone else's booking", async () => {
    bookingOf(owner, "6300000002");
    const input = [{ pnr: "6300000002", category: "service", text: "Nobody signed in here." }];
    expect((await call(MODULE, "raiseDispute", input)).error).toBe("Sign in first.");
    expect((await call(MODULE, "raiseDispute", input, { as: stranger })).error).toBe(
      "No such booking.",
    );
  });

  it("refuses a second open dispute on the same booking", async () => {
    const again = await call(
      MODULE,
      "raiseDispute",
      [{ pnr: "6300000001", category: "service", text: "Raising the same thing again." }],
      { as: owner },
    );
    expect(again.error).toBe("This booking already has an open dispute.");
  });
});

describe("passengerWrite()", () => {
  it("only the dispute's passenger writes to it", async () => {
    const input = [{ id: disputeId, text: "Hello?" }];
    expect((await call(MODULE, "passengerWrite", input)).error).toBe("Sign in first.");
    for (const other of [stranger, wrOperator]) {
      expect((await call(MODULE, "passengerWrite", input, { as: other })).error).toBe(
        "No such dispute.",
      );
    }
    const mine = await call<{ ok: boolean }>(MODULE, "passengerWrite", input, {
      as: owner,
      rollback: true,
    });
    expect(mine.value?.ok).toBe(true);
  });
});

describe("staffWrite()", () => {
  it("passengers and other zones are refused; the zone's operator replies", async () => {
    const input = [{ id: disputeId, text: "Looking into it.", action: "reply" }];
    expect((await call(MODULE, "staffWrite", input, { as: owner })).error).toBe(
      "The console is for operators.",
    );
    expect((await call(MODULE, "staffWrite", input, { as: nrOperator })).error).toBe(
      "No such dispute.",
    );
    const reply = await call<{ ok: boolean }>(MODULE, "staffWrite", input, {
      as: wrOperator,
      rollback: true,
    });
    expect(reply.value?.ok).toBe(true);
  });
});

describe("disputeThread()", () => {
  it("is the passenger's and the zone's, nobody else's", async () => {
    for (const reader of [owner, wrOperator]) {
      expect((await call(MODULE, "disputeThread", [disputeId], { as: reader })).ok).toBe(true);
    }
    for (const other of [stranger, nrOperator]) {
      expect((await call(MODULE, "disputeThread", [disputeId], { as: other })).error).toBe(
        "No such dispute.",
      );
    }
  });
});
