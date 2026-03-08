# Goal Description
The user wants to enhance the `fast build` command with two features:
1. **Build time logging**: Log how long the build takes (e.g., `Build completed in 150ms`).
2. **Binary build support**: Provide a way to compile the Fast project into a standalone executable (binary) using Bun's native binary compilation capabilities.

## Proposed Changes

### `packages/cli/src/index.ts`
1. **Build time logging**: 
   - Wrap the `Bun.build` execution in a `performance.now()` timer.
   - Output the time taken in the success log.

2. **Binary Build Support**:
   - The user asked to "support binary build as well".
   - Bun supports building standalone binaries via `bun build ./entry.ts --compile --outfile myapp`.
   - In the Fast framework context, what would the binary entrypoint be? Fast projects run via `bun fast dev` or `bun fast start`.
   - If a project wants a binary, they likely want a server that embeds the `fast start` server logic and the client-side statically built bundle.
   - Currently, `fast` is a CLI tool. A user's Fast application doesn't have an explicit entrypoint by default (it just uses `pages/`).
   - The `fast build` command should:
     - Check if `--compile` flag is present in `process.argv`.
     - Output the client-side bundle as usual.
     - Also build a server-side entrypoint. Wait, how do we compile the server?
     - We can generate a temporary entrypoint `.fast/server-entry.ts` that basically imports `@fast/cli` and invokes the "start" server programmatically, or we can compile the actual `@fast/cli` as the entrypoint for the user's project but locked to the "start" command.
     - Alternatively, we can use `Bun.build({ ... target: 'bun', compile: true })`.

Wait, the prompt says "Also, support binary build as well".
This most likely means inside `fast build`, if the user runs `fast build --compile` (or we just do it by default if another flag is passed?), or maybe just do both if a flag is passed.
Let's see if we can parse the `--compile` flag.
If `--compile` is passed:
We need an entry point for the server. Currently there is no explicit `server.ts` generated? The `create` command doesn't create one. `fast start` acts as the server.
So the binary would need to launch the `fast start` server serving the current `projectPath`.

Let's generate a temporary entrypoint that runs the server.
Or, we can `bun build .fast/dist/server.ts --compile --outfile app`.
Since `fast start` is deeply embedded in `packages/cli/src/index.ts`, creating a binary out of the project might be tricky if we don't compile the CLI itself.
Wait! Bun's `compile` flag takes an entrypoint and bundles everything. We can write a quick generated `.fast/server.ts` that imports `{ startServer }` from `@fast/cli` and calls it? But the CLI is just a big switch statement.

Let's extract the server logic from `dev`/`start` into a function, or just spawn `bun build --compile <path-to-fast-cli> --outfile my-app`?
If we do `bun build --compile --outfile server-binary`, the user's `pages/` need to be bundled inside it. But `Bun.build --compile` bundles static imports. Dynamic imports (`await import(...)`) for routes will NOT be bundled in the binary unless we statically import them or Bun's new `--compile` supports it.

Actually, the easiest way to support "binary build" in Fast is just to execute `bun build --compile` on a generated entry point that imports all routes.
Or does the user just mean adding `--compile` to the client `Bun.build`? No, client `Bun.build` generates a browser bundle. A binary build means producing a server executable.

Let's check Bun's `compile` API: `Bun.build({ compile: true })` works as of Bun 1.1 for compiling standalone executables.
If we add `--compile` flag to `fast build`:
1. Generate `.fast/server.ts`.
2. Statically construct the server.
This is complex. Is there a simpler interpretation?

Maybe the user just wants the Fast CLI to support `--compile` or `compile: true` inside `Bun.build` for their `server.ts`?
If the user's project has a `server.ts`, we can compile that.
Let's check if there's a convention for `server.ts`. The documentation we wrote earlier said:
```
my-app/
  pages/
  db/
  auth.config.ts
  server.ts            # Server entry point
```
Ah! `server.ts` is the server entry point!
So if `server.ts` exists, `fast build` should probably build it with `target: 'bun'`!
If they pass `--compile`, we set `compile: true` for the server build.

Let's check if `server.ts` was indeed what Fast users use to run their app.
Wait, earlier I noted that Fast apps just run via `fast dev` and `fast start`.
But if they want a binary build, they might have a custom `server.ts` or we generate one.

Let's look at `packages/core/src/server.ts`. It exports `server`, `registerSSRRoute`, etc.

Let's modify `fast build`:
1. Parse flags (e.g., `--compile` or `-c`).
2. Add build time logging for the client bundle.
3. If `--compile` is passed (or always if `server.ts` exists?), build the server bundle.
Actually, if the user asks for binary build, we should look for `server.ts` or generate a simple one.

Let's check what Bun's `Bun.build` supports. 
```ts
const serverBuild = await Bun.build({
  entrypoints: [serverEntry],
  target: 'bun',
  compile: isCompile, 
  outfile: 'my-app',
});
```
Wait, if `fast start` is the standard way to run the app, the binary should ideally just run `fast start` equivalent.

Let's look at how we can implement this.
