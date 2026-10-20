import { describe, expect, it } from "bun:test";

import { transform } from "../src/index";

// PRD-136: `on` is a reactive condition like `when`; `is` values stay plain.

function compile(body: string): string {
  const source = `import { Switch, Match, state } from "@fast/core";
export default function Page() {
  const status = state("a");
  return ${body};
}
`;
  return transform("/app/routes/page.tsx", source).code;
}

describe("transform(): <Switch on> and <Match is>", () => {
  it("wraps on in compute() like when", () => {
    const code = compile(`<Switch on={status.value}><Match is="a">x</Match></Switch>`);
    expect(code).toContain("on={compute(() => status.value)}");
  });

  it("wraps a bare signal given to on", () => {
    const code = compile(`<Switch on={status}><Match is="a">x</Match></Switch>`);
    expect(code).toContain("on={compute(() => status.value)}");
  });

  it("leaves is plain, a read of a signal included", () => {
    const code = compile(
      `<Switch on={status.value}><Match is="a">x</Match><Match is={["b", status.value]}>y</Match></Switch>`,
    );
    expect(code).toContain('is="a"');
    expect(code).toContain('is={["b", status.value]}');
    expect(code).not.toContain("is={compute");
  });

  it("thunks the children of a Match is and Match default", () => {
    const code = compile(
      `<Switch on={status.value}><Match is="a">x</Match><Match default>y</Match></Switch>`,
    );
    expect(code).toContain('<Match is="a">{() => <>x</>}</Match>');
    expect(code).toContain("<Match default>{() => <>y</>}</Match>");
  });

  it("still wraps when", () => {
    const code = compile(`<Switch><Match when={status.value === "a"}>x</Match></Switch>`);
    expect(code).toContain('when={compute(() => status.value === "a")}');
  });
});
