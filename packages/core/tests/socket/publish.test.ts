import { afterEach, describe, expect, it } from "bun:test";

import { _joinTopic, _setPublisher, publish } from "../../src/socket/publish";

afterEach(() => _setPublisher(null));

describe("publish() - server-wide topics", () => {
  it("returns false when no server is listening", () => {
    expect(publish("room", { a: 1 })).toBe(false);
  });

  it("sends a JSON frame through the installed publisher", () => {
    const sent: [string, string][] = [];
    _setPublisher((topic, frame) => sent.push([topic, frame]));
    expect(publish("room", { a: 1 })).toBe(true);
    expect(sent).toEqual([["room", '{"a":1}']]);
  });
});

// ---------------------------------------------------------------------------
// PRD-88 FR3: publish() encodes through the send schemas of the sockets in the topic
// ---------------------------------------------------------------------------

describe("publish(): the topic's send schemas", () => {
  function strict(name: string): (message: unknown) => string {
    return (message) => {
      if (typeof message !== "object" || message === null || !(name in message)) {
        throw new TypeError(`Outgoing socket message failed the send schema: needs ${name}`);
      }
      return JSON.stringify(message);
    };
  }

  it("encodes a topic's message as the joined socket's send does", () => {
    const sent: string[] = [];
    _setPublisher((_topic, frame) => sent.push(frame));
    _joinTopic("chat", "routes/chat.tsx", strict("text"));
    expect(publish("chat", { text: "hi" })).toBe(true);
    expect(() => publish("chat", { count: 1 })).toThrow(/needs text/);
    expect(sent).toEqual(['{"text":"hi"}']);
  });

  it("accepts what any of the topic's sockets accepts", () => {
    const sent: string[] = [];
    _setPublisher((_topic, frame) => sent.push(frame));
    _joinTopic("mixed", "routes/a.tsx", strict("text"));
    _joinTopic("mixed", "routes/b.tsx", strict("level"));
    publish("mixed", { level: 1 });
    expect(() => publish("mixed", { other: 1 })).toThrow(/needs text/);
    expect(sent).toEqual(['{"level":1}']);
  });

  it("sends plain JSON to a topic no socket joined", () => {
    const sent: string[] = [];
    _setPublisher((_topic, frame) => sent.push(frame));
    publish("nobody", { any: true });
    expect(sent).toEqual(['{"any":true}']);
  });
});

describe("publish(): topic bookkeeping", () => {
  it("forgets topics nobody is in once many rooms were joined", () => {
    const occupied = new Set(["keep"]);
    _setPublisher(
      () => undefined,
      (topic) => (occupied.has(topic) ? 1 : 0),
    );
    const refuse = (): string => {
      throw new TypeError("refused");
    };
    _joinTopic("keep", "a.tsx", refuse);
    _joinTopic("gone", "a.tsx", refuse);
    for (let i = 0; i < 1100; i++) _joinTopic(`room:${i}`, "a.tsx", refuse);
    expect(() => publish("keep", 1)).toThrow("refused");
    expect(publish("gone", 1)).toBe(true);
  });
});

describe("publish(): pruning is amortized (PRD-88 review 3)", () => {
  it("asks for subscriber counts a bounded number of times while every room stays occupied", () => {
    let asked = 0;
    _setPublisher(
      () => undefined,
      () => {
        asked += 1;
        return 1;
      },
    );
    for (let i = 0; i < 4000; i++) _joinTopic(`busy:${i}`, "a.tsx", JSON.stringify);
    // Each prune doubles the size the next one waits for: about 1024 + 2048 counts, not millions.
    expect(asked).toBeLessThan(4000);
  });
});
