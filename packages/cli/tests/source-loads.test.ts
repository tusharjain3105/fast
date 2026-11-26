// PRD-160 follow-up: a load that only runs in the browser, inside an onMount or an
// event handler, is not a server data load and does not hold a page to ssr.
import { describe, expect, it } from "bun:test";

import { firstLoad, LOADS_DATA } from "../src/source-loads";

function lineOf(code: string, needle: string): number {
  return code.slice(0, code.indexOf(needle)).split("\n").length;
}

// ---------------------------------------------------------------------------
// Client-only callbacks do not count
// ---------------------------------------------------------------------------

describe("firstLoad(): client-only callbacks", () => {
  it("a fetch inside an onMount callback: not a load", () => {
    const code = `export default function Page() {
  return <div title="⚡ é" onMount={() => void fetch("/api/me")}>⚡ hi</div>;
}
`;
    expect(firstLoad(code, "page.tsx")).toBeNull();
  });

  it("a fetch inside an onClick handler: not a load", () => {
    const code = `export default function Page() {
  return <button onClick={async () => { await fetch("/api/like", { method: "POST" }); }}>Like</button>;
}
`;
    expect(firstLoad(code, "page.tsx")).toBeNull();
  });

  it("an on:click handler: not a load", () => {
    const code = `export default function Page() {
  return <button on:click={() => fetch("/api/x")}>x</button>;
}
`;
    expect(firstLoad(code, "page.tsx")).toBeNull();
  });

  it("an h() call with an onMount prop: not a load", () => {
    const code = `export default function Page() {
  return h("div", { onMount: () => void fetch("/api/me") }, "hi");
}
`;
    expect(firstLoad(code, "page.ts")).toBeNull();
  });

  it("a local function only called from onMount and onClick: not a load", () => {
    const code = `export default function Layout() {
  async function loadUser(): Promise<void> {
    const res = await fetch("/api/auth/me");
    void res;
  }
  const logout = async (): Promise<void> => {
    await fetch("/api/auth/logout", { method: "POST" });
  };
  return (
    <div onMount={() => void loadUser()}>
      <button onClick={() => void logout()}>Logout</button>
    </div>
  );
}
`;
    expect(firstLoad(code, "layout.tsx")).toBeNull();
    expect(LOADS_DATA.test(code)).toBe(false);
  });

  it("a fetch( in a comment: not a load, and a real one after it is named at its own line", () => {
    const code = `// Avoids an SSR self-fetch (relative URLs do not resolve server-side).
/* fetch("/x") */
export const posts = await fetch("/api/posts");
`;
    expect(firstLoad(code, "page.tsx")).toEqual({ what: "fetch()", line: 3 });
  });

  it("a handler passed by name: not a load", () => {
    const code = `export default function Page() {
  const like = () => fetch("/api/like");
  return <button onClick={like}>Like</button>;
}
`;
    expect(firstLoad(code, "page.tsx")).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Loads that can run on the server still count
// ---------------------------------------------------------------------------

describe("firstLoad(): loads that can run on the server", () => {
  it("a top-level fetch: a load", () => {
    const code = `const data = await fetch("/api/posts");
export default function Page() {
  return <p>{String(data)}</p>;
}
`;
    expect(firstLoad(code, "page.tsx")).toEqual({ what: "fetch()", line: 1 });
  });

  it("a fetch in the component body: a load", () => {
    const code = `export default function Page() {
  void fetch("/api/posts");
  return <p>hi</p>;
}
`;
    expect(firstLoad(code, "page.tsx")).toEqual({ what: "fetch()", line: 2 });
  });

  it("a fetch inside a function called at top level: stays a load", () => {
    const code = `export default function Page() {
  function load() {
    return fetch("/api/posts");
  }
  void load();
  return <div onMount={() => void load()}>hi</div>;
}
`;
    expect(firstLoad(code, "page.tsx")).toEqual({ what: "fetch()", line: 3 });
  });

  it("a fetch inside query(): a load", () => {
    const code = `export const posts = query(() => fetch("/api/posts"));
`;
    expect(firstLoad(code, "page.tsx")?.what).toBe("query()");
  });

  it("an exported function with a fetch: a load, its importers may call it", () => {
    const code = `export async function loadPosts() {
  return fetch("/api/posts");
}
`;
    expect(firstLoad(code, "lib.ts")).toEqual({ what: "fetch()", line: 2 });
  });

  it("a component's onClick prop: a load, the component may call it while rendering", () => {
    const code = `export default function Page() {
  return <Button onClick={() => fetch("/api/like")}>Like</Button>;
}
`;
    expect(firstLoad(code, "page.tsx")?.what).toBe("fetch()");
  });

  it("a mixed file, one fetch in onMount and one in the body: a load at the body's line", () => {
    const code = `export default function Page() {
  const mounted = () => fetch("/api/me");
  void fetch("/api/posts");
  return <div onMount={mounted}>hi</div>;
}
`;
    expect(firstLoad(code, "page.tsx")).toEqual({
      what: "fetch()",
      line: lineOf(code, `fetch("/api/posts")`),
    });
  });

  it("source that does not parse: every match still counts", () => {
    const code = `export default function Page( {
  return <div onMount={() => fetch("/api/me")}>hi</div>;
`;
    expect(firstLoad(code, "page.tsx")?.what).toBe("fetch()");
  });
});
