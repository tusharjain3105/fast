import { transform } from "@fast/compiler";

export function runCompilerDemo(): void {
  // --- signal read wrapped in compute() ---
  const signalSrc = `function Greeting() { return <p>{name.value}</p>; }`;
  const { code: signalOut, hasComputeWraps: w1 } = transform("test.tsx", signalSrc);

  console.log(`[compiler] input:  ${signalSrc}`);
  console.log(`[compiler] output: ${signalOut}`);
  console.assert(
    signalOut.includes("compute(() => name.value)"),
    "[compiler] signal read must be wrapped",
  );
  console.assert(w1 === true, "[compiler] hasComputeWraps must be true");
  console.log("[compiler] signal read → compute() OK");

  // --- expression containing .value ---
  const exprSrc = `function Counter() { return <div>{count.value + 1}</div>; }`;
  const { code: exprOut } = transform("test.tsx", exprSrc);
  console.assert(
    exprOut.includes("compute(() => count.value + 1)"),
    "[compiler] expression wrap must include full expr",
  );
  console.log("[compiler] expression wrap OK");

  // --- static literal NOT wrapped ---
  const staticSrc = `function Label() { return <span>{"hello"}</span>; }`;
  const { code: staticOut, hasComputeWraps: w2 } = transform("test.tsx", staticSrc);
  console.assert(!staticOut.includes("compute("), "[compiler] static literal must not be wrapped");
  console.assert(w2 === false, "[compiler] hasComputeWraps must be false for static source");
  console.log("[compiler] static literal skip OK");

  // --- plain property access NOT wrapped (no .value) ---
  const plainSrc = `function List() { return <div>{items.length}</div>; }`;
  const { code: plainOut } = transform("test.tsx", plainSrc);
  console.assert(!plainOut.includes("compute("), "[compiler] plain property must not be wrapped");
  console.log("[compiler] plain property skip OK");

  // --- logical conditional {cond && <El/>} ---
  const condSrc = `function Foo() { return <div>{visible && <span>hi</span>}</div>; }`;
  const { code: condOut } = transform("test.tsx", condSrc);
  console.assert(
    condOut.includes("compute(() => visible && <span>hi</span>)"),
    "[compiler] logical conditional must be wrapped",
  );
  console.log("[compiler] logical conditional → compute() OK");

  // --- ternary conditional {ok ? <A/> : <B/>} ---
  const ternarySrc = `function Foo() { return <div>{ok ? <A /> : <B />}</div>; }`;
  const { code: ternaryOut } = transform("test.tsx", ternarySrc);
  console.assert(
    ternaryOut.includes("compute(() => ok ? <A /> : <B />)"),
    "[compiler] ternary conditional must be wrapped",
  );
  console.log("[compiler] ternary conditional → compute() OK");

  // --- no double-wrap ---
  const doubleSrc = `function Foo() { return <div>{compute(() => x.value)}</div>; }`;
  const { code: doubleOut } = transform("test.tsx", doubleSrc);
  const matches = doubleOut.match(/compute\(/g) ?? [];
  console.assert(
    matches.length === 1,
    "[compiler] already-wrapped compute() must not be double-wrapped",
  );
  console.log("[compiler] double-wrap prevention OK");

  // --- multiple expressions in one element ---
  const multiSrc = `function Foo() { return <div><span>{a.value}</span><span>{b.value}</span></div>; }`;
  const { code: multiOut } = transform("test.tsx", multiSrc);
  const multiMatches = multiOut.match(/compute\(\(\) =>/g) ?? [];
  console.assert(multiMatches.length === 2, "[compiler] two signal reads must each be wrapped");
  console.log(`[compiler] multiple wraps OK — ${multiMatches.length} compute() calls inserted`);

  // --- bare reactive identifier auto-detection ---
  const bareSrc = `const name = state("John"); function Greeting() { return <p>{name}</p>; }`;
  const { code: bareOut } = transform("test.tsx", bareSrc);
  console.assert(
    bareOut.includes("compute(() => name.value)"),
    "[compiler] bare reactive identifier must get .value and be wrapped",
  );
  console.log("[compiler] bare reactive identifier → compute(() => name.value) OK");

  // --- multiple bare reactive identifiers in one expression ---
  const multiBareSrc = `const first = state("John"); const last = state("Doe"); function Greeting() { return <p>{first + " " + last}</p>; }`;
  const { code: multiBareOut } = transform("test.tsx", multiBareSrc);
  console.assert(
    multiBareOut.includes('compute(() => first.value + " " + last.value)'),
    "[compiler] each bare reactive identifier must get .value",
  );
  console.log("[compiler] multiple bare reactive identifiers OK");
}
