// Client-side stub for Node.js builtins.
// This prevents the browser from choking on 'node:*' imports
// leaked from server-only code (like adapters).

export const resolve = (...args: string[]) => args.join("/");
export const join = (...args: string[]) => args.join("/");
export const dirname = (path: string) => path.substring(0, path.lastIndexOf("/"));
export const basename = (path: string) => path.substring(path.lastIndexOf("/") + 1);
export const extname = (path: string) => path.substring(path.lastIndexOf("."));

// Stub globals for browser
if (typeof window !== "undefined") {
  (window as any).process = {
    cwd: () => "/",
    env: {},
    browser: true,
  };
  (window as any).Bun = {
    file: () => ({
      exists: () => Promise.resolve(false),
      text: () => Promise.resolve(""),
    }),
  };
  (window as any).process = {
    cwd: () => "/",
    env: {},
    browser: true,
  };
  // Add common no-ops to prevent "is not a function" errors
  const noop = () => ({});
  const noopArr = () => [];
  (window as any).fs = {
    readdirSync: noopArr,
    statSync: () => ({ isDirectory: () => false }),
    readFileSync: () => "",
    writeFileSync: noop,
    existsSync: () => false,
  };
}

export const readdirSync = () => [];
export const statSync = () => ({ isDirectory: () => false });
export const readFileSync = () => "";
export const writeFileSync = () => {};
export const existsSync = () => false;

export default {
  resolve,
  join,
  dirname,
  basename,
  extname,
  readdirSync,
  statSync,
  readFileSync,
  writeFileSync,
  existsSync,
};
