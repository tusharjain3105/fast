import "../helpers/db";
import { describe, expect, it } from "bun:test";

import { testFlow } from "@fast/core/testing";

import { dispute } from "../../flows/dispute.flow";
import { migrate } from "../helpers/flow-db";

let counter = 0;

async function opened() {
  counter++;
  const disputeId = `dp_${counter}`;
  const t = testFlow(dispute, {
    data: { disputeId, pnr: "4100000001", userId: 10, zone: "WR", category: "refund_missing" },
    key: { disputeId },
    now: Date.parse("2027-07-01T10:00:00+05:30"),
  });
  await migrate(t.database);
  t.database.run(
    "INSERT INTO disputes (id, pnr, user_id, zone, category, status, created_at, updated_at) VALUES (?, '4100000001', 10, 'WR', 'refund_missing', 'opened', 0, 0)",
    [disputeId],
  );
  await t.send("open", { text: "My refund has not arrived." }, { actor: "user:10" });
  return { t, disputeId };
}

const statusOf = (t: ReturnType<typeof testFlow>, id: string): string =>
  (t.database.query("SELECT status FROM disputes WHERE id = ?").get(id) as { status: string })
    .status;

const messages = (t: ReturnType<typeof testFlow>, id: string): unknown[] =>
  t.database
    .query(
      "SELECT author_role AS role, body FROM dispute_messages WHERE dispute_id = ? ORDER BY id",
    )
    .all(id);

describe("dispute flow: conversation", () => {
  it("opening waits for an operator and records the first message", async () => {
    const { t, disputeId } = await opened();
    expect(t.state).toBe("awaiting_operator");
    expect(statusOf(t, disputeId)).toBe("awaiting_operator");
    expect(messages(t, disputeId)).toEqual([
      { role: "passenger", body: "My refund has not arrived." },
    ]);
  });

  it("replies pass the turn between the two sides", async () => {
    const { t, disputeId } = await opened();
    await t.send("reply", { text: "Checking with the bank." }, { actor: "staff:2" });
    expect(t.state).toBe("awaiting_passenger");
    await t.send("reply", { text: "Thanks." }, { actor: "user:10" });
    expect(t.state).toBe("awaiting_operator");
    expect(messages(t, disputeId)).toHaveLength(3);
  });

  it("a staff reply is audited", async () => {
    const { t, disputeId } = await opened();
    await t.send("reply", { text: "Checking." }, { actor: "staff:2" });
    const rows = t.database
      .query("SELECT actor, action FROM audit_log WHERE entity = 'dispute' AND entity_id = ?")
      .all(disputeId);
    expect(rows).toEqual([{ actor: 2, action: "dispute.reply" }]);
  });

  it("a stranger cannot reply", async () => {
    const { t, disputeId } = await opened();
    const result = await t.send("reply", { text: "hi" }, { actor: "user:99" });
    expect(result.errors?.text).toBeDefined();
    expect(messages(t, disputeId)).toHaveLength(1);
  });
});

describe("dispute flow: SLA", () => {
  it("no operator reply within 24 hours escalates to admins", async () => {
    const { t, disputeId } = await opened();
    await t.advance("23h");
    expect(t.state).toBe("awaiting_operator");
    await t.advance("1h");
    expect(t.state).toBe("escalated");
    expect(statusOf(t, disputeId)).toBe("escalated");
    expect(t.effects.names()).toContain("escalate");
  });

  it("a passenger writing to an escalated dispute does not alert the admins again", async () => {
    const { t, disputeId } = await opened();
    await t.advance("24h");
    await t.send("reply", { text: "Any news?" }, { actor: "user:10" });
    expect(t.state).toBe("escalated");
    expect(t.effects.names().filter((name) => name === "escalate")).toHaveLength(1);
    expect(messages(t, disputeId)).toHaveLength(2);
  });

  it("a passenger's follow-ups do not push the escalation out", async () => {
    const { t } = await opened();
    await t.advance("20h");
    await t.send("reply", { text: "Any update?" }, { actor: "user:10" });
    await t.advance("4h");
    expect(t.state).toBe("escalated");
  });

  it("an operator's reply in time stops the clock", async () => {
    const { t } = await opened();
    await t.advance("10h");
    await t.send("reply", { text: "On it." }, { actor: "staff:2" });
    await t.advance("2d");
    expect(t.state).toBe("awaiting_passenger");
  });
});

describe("dispute flow: resolution", () => {
  it("only staff resolve", async () => {
    const { t, disputeId } = await opened();
    const refused = await t.send("resolve", { text: "Done" }, { actor: "user:10" });
    expect(refused.errors?.text).toBeDefined();
    expect(t.state).toBe("awaiting_operator");
    await t.send("resolve", { text: "Refund re-sent on 2 July." }, { actor: "staff:2" });
    expect(t.state).toBe("resolved");
    expect(statusOf(t, disputeId)).toBe("resolved");
  });

  it("the passenger can reopen within 7 days", async () => {
    const { t } = await opened();
    await t.send("resolve", { text: "Paid." }, { actor: "staff:2" });
    await t.advance("6d");
    await t.send("reopen", { text: "Still nothing." }, { actor: "user:10" });
    expect(t.state).toBe("awaiting_operator");
  });

  it("after 7 days the dispute closes and cannot be reopened", async () => {
    const { t, disputeId } = await opened();
    await t.send("reject", { text: "Not a fare issue." }, { actor: "staff:2" });
    await t.advance("7d");
    expect(t.state).toBe("closed");
    const late = await t.send("reopen", { text: "Please look again." }, { actor: "user:10" });
    expect(late.applied).toBe(false);
    expect(statusOf(t, disputeId)).toBe("closed");
  });
});
