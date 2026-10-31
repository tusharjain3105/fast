// PRD-152: inside a `fast build --compile` binary every module's `import.meta.dir` is Bun's
// virtual `/$bunfs/root`, so an app that opens a file beside its code (a database next to
// db/index.ts) would look inside the binary. The compile build rewrites those reads in the app's
// own modules to the app folder the binary found when it started.

const APP_DIR = "globalThis.__FAST_APP_DIR__";
const IMPORT_META_PATH = /\bimport\.meta\.(dirname|filename|dir|path|url)\b/g;

/** `source` of the app module at `appRelativeFile` with its import.meta paths made runtime ones. */
export function rewriteImportMeta(source: string, appRelativeFile: string): string {
  const file = `/${appRelativeFile.split("\\").join("/")}`;
  const dir = file.slice(0, file.lastIndexOf("/"));
  return source.replace(IMPORT_META_PATH, (_match, key: string) => {
    if (key === "url") return `("file://" + ${APP_DIR} + ${JSON.stringify(file)})`;
    if (key === "dir" || key === "dirname") return `(${APP_DIR} + ${JSON.stringify(dir)})`;
    return `(${APP_DIR} + ${JSON.stringify(file)})`;
  });
}
