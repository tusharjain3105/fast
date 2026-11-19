import { describe, expect, it } from "bun:test";

import { compute } from "@fast/core";

import { read } from "../../ui/read";

describe("read()", () => {
  it("unwraps a compute and passes plain values through", () => {
    expect(read(compute(() => "NDLS"))).toBe("NDLS");
    expect(read("BCT")).toBe("BCT");
    expect(read(0)).toBe(0);
  });
});
