import { afterEach, describe, expect, it } from "bun:test";

import { _setPublisher, publish } from "../../src/socket/publish";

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
