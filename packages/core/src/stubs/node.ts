// Client-side stub for Node.js builtins.
// This prevents the browser from choking on 'node:*' imports
// leaked from server-only code (like adapters).
//
// Nothing in this repository imports these by name, and a search for callers
// finds none. They are reached by bundler alias: the build maps `node:path`,
// `node:os` and friends onto this module, so the reference is in the build
// configuration rather than in any source file. Do not delete them as dead code.

export const resolve = (...args: string[]) => args.join("/");
export const join = (...args: string[]) => args.join("/");
export const dirname = (path: string) => path.substring(0, path.lastIndexOf("/"));
export const basename = (path: string) => path.substring(path.lastIndexOf("/") + 1);
export const extname = (path: string) => path.substring(path.lastIndexOf("."));

// Stub globals for browser
if (typeof window !== "undefined") {
  // oxlint-disable-next-line typescript/no-explicit-any -- Stubs require any to mock globals
  (window as any).process = {
    cwd: () => "/",
    env: {},
    browser: true,
  };
  // oxlint-disable-next-line typescript/no-explicit-any -- Stubs require any to mock globals
  (window as any).Bun = {
    file: () => ({
      exists: () => Promise.resolve(false),
      text: () => Promise.resolve(""),
    }),
  };
  // oxlint-disable-next-line typescript/no-explicit-any -- Stubs require any to mock globals
  (window as any).process = {
    cwd: () => "/",
    env: {},
    browser: true,
  };
  // Add common no-ops to prevent "is not a function" errors
  const noop = () => ({});
  const noopArr = () => [];
  // oxlint-disable-next-line typescript/no-explicit-any -- Stubs require any to mock globals
  (window as any).fs = {
    readdirSync: noopArr,
    statSync: () => ({ isDirectory: () => false }),
    readFileSync: () => "",
    writeFileSync: noop,
    existsSync: () => false,
  };
  const bufferInstance = {
    length: 0,
    toString: () => "",
    fill: () => bufferInstance,
    write: () => 0,
  };

  const bufferInstanceProxy = new Proxy(bufferInstance, {
    get(target: any, prop) {
      if (prop === Symbol.toPrimitive) return (hint: string) => (hint === "number" ? 0 : "");
      if (prop === "toString") return () => "";
      if (prop === "valueOf") return () => 0;
      if (prop in target) return target[prop];
      return () => target; // Catch-all for writeUInt32BE, etc.
    },
  });

  // oxlint-disable-next-line typescript/no-explicit-any -- Stubs require any to mock globals
  (window as any).Buffer = new Proxy(
    {
      from: () => bufferInstanceProxy,
      alloc: () => bufferInstanceProxy,
      allocUnsafe: () => bufferInstanceProxy,
      concat: () => bufferInstanceProxy,
      isBuffer: () => false,
    },
    {
      get(target: any, prop) {
        if (prop in target) return target[prop];
        return () => bufferInstanceProxy;
      },
    },
  );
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

// --- Missing Exports ---
export const performance =
  typeof window !== "undefined" ? window.performance : { now: () => Date.now() };
export const Buffer = typeof window !== "undefined" ? (window as any).Buffer : {};
export const platform = () => "browser";
export const arch = () => "x64";
export const freemem = () => 0;
export const totalmem = () => 0;
export const uptime = () => 0;
export const homedir = () => "/";
export const tmpdir = () => "/tmp";
export const cpus = () => [];
export const type = () => "Browser";
export const release = () => "0.0.0";
export const hostname = () => "localhost";
export const loadavg = () => [0, 0, 0];
export const networkInterfaces = () => ({});
export const userInfo = () => ({});

// Stream stubs
export class Readable {
  pipe() {
    return this;
  }
  on() {
    return this;
  }
  push() {
    return false;
  }
}
export class Writable {
  write() {
    return true;
  }
  end() {
    return this;
  }
  on() {
    return this;
  }
}
export class Duplex extends Readable {}
export class Transform extends Duplex {}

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
  performance,
  Buffer,
  platform,
  arch,
  freemem,
  totalmem,
  uptime,
  homedir,
  tmpdir,
  cpus,
  type,
  release,
  hostname,
  loadavg,
  networkInterfaces,
  userInfo,
  Readable,
  Writable,
  Duplex,
  Transform,
};
