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
  // biome-ignore lint/suspicious/noExplicitAny: Stubs require any to mock globals
  (window as any).process = {
    cwd: () => "/",
    env: {},
    browser: true,
  };
  // biome-ignore lint/suspicious/noExplicitAny: Stubs require any to mock globals
  (window as any).Bun = {
    file: () => ({
      exists: () => Promise.resolve(false),
      text: () => Promise.resolve(""),
    }),
  };
  // biome-ignore lint/suspicious/noExplicitAny: Stubs require any to mock globals
  (window as any).process = {
    cwd: () => "/",
    env: {},
    browser: true,
  };
  // Add common no-ops to prevent "is not a function" errors
  const noop = () => ({});
  const noopArr = () => [];
  // biome-ignore lint/suspicious/noExplicitAny: Stubs require any to mock globals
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

// Async stubs
export const readFile = () => Promise.resolve("");
export const readdir = () => Promise.resolve([]);
export const stat = () => Promise.resolve({ isDirectory: () => false });
export const writeFile = () => Promise.resolve();
export const exists = () => Promise.resolve(false);

export const promises = {
  readFile,
  readdir,
  stat,
  writeFile,
  exists,
};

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
  readFile,
  readdir,
  stat,
  writeFile,
  exists,
  promises,
};
