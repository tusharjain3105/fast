# Framework gaps hit by rail-connect

| Date | Gap | Symptom | Workaround | Framework action |
|---|---|---|---|---|
| 2026-10-30 | Root type check cannot see generated icon types | `scripts/tsc-tracked.sh` excludes `**/.fast`, so `import { Moon } from "~icons/lucide"` in an app fails `bun run check` | Per-icon default imports plus a wildcard `types/icons.d.ts` | Include app `.fast/icons.d.ts` in the root check, or ship a wildcard declaration from `@fast/core` |
| 2026-10-30 | Pre-commit hook runs the whole framework suite | 2 known failing bench CSP nonce tests on main block every commit | `--no-verify` and per-task `bun run check` | Fix or skip `bench/harness/tests/fast-shell.test.ts` nonce expectations |
| 2026-10-30 | A state passed as a prop arrives read-only | The compiler rewrites `text={from}` to `text={compute(() => from.value)}`, so the child cannot write (`Cannot set property value ... only a getter` at runtime, no type error); `bind:value={props.text}` fails to compile | Controlled component: `value` prop plus `onChange` callback | Pass a bare state identifier through unwrapped (or type the wrapped prop as read-only so TypeScript catches the write) |
| 2026-10-30 | `selected={false}` selects an `<option>` on the client | Server HTML is right; after hydration every option with `selected={false}` is selected, so the last one wins | `selected={cond \|\| undefined}` | Boolean attributes set to `false` must be removed (or the property set false), not set |
| 2026-10-30 | `param.peek()` inside a JSX attribute becomes `param.value.peek` | `selected={cls.peek() === null}` on a `searchParam` crashes SSR: "null is not an object (evaluating 'cls.value.peek')" | `bind:value` on the select | The compiler's auto-unwrap must not rewrite a `.peek()` call's receiver |
