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

describe("transform(): <Match> locations for the dev-time errors", () => {
  const source = `import { Switch, Match } from "@fast/core";
export default function Page({ mode }) {
  return (
    <Switch on={mode.value}>
      <Match is="a">x</Match>
      <Match default>y</Match>
    </Switch>
  );
}
`;

  it("records the line of each Match relative to sourceRoot", () => {
    const { code } = transform("/app/routes/page.tsx", source, { sourceRoot: "/app" });
    expect(code).toContain('<Match __loc={"routes/page.tsx:5:7"} is="a">');
    expect(code).toContain('<Match __loc={"routes/page.tsx:6:7"} default>');
  });

  it("records nothing without sourceRoot", () => {
    const { code } = transform("/app/routes/page.tsx", source);
    expect(code).not.toContain("__loc");
  });
});

describe("transform(): <Match is> conditions for the mismatch warning", () => {
  it("records the is value as __expr with sourceRoot", () => {
    const source = `import { Switch, Match } from "@fast/core";
export default function Page({ mode }) {
  return <Switch on={mode.value}><Match is={["a", "b"]}>x</Match></Switch>;
}
`;
    const { code } = transform("/app/routes/page.tsx", source, { sourceRoot: "/app" });
    expect(code).toContain('__expr={"[\\"a\\", \\"b\\"]"}');
  });
});
