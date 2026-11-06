// The dev server answers a project path as a module, and `A=hunter2` from a .env file is valid
// JavaScript. A dot segment names a file or folder that is never app source: .env files, .git,
// .fast internals. Fast's own dot paths (/.fast/dist/client) are answered before this is asked.

/**
 * True when any segment of the path, decoded, starts with a dot, `.` and `..` included. A
 * leading `/.well-known/` is the one dot folder served on purpose, from public/.
 */
export function hasDotSegment(pathname: string): boolean {
  let decoded: string;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    // Undecodable is not a path any module import produces.
    return true;
  }
  const segments = decoded.split(/[/\\]/);
  const start = Object.is(segments[1], ".well-known") ? 2 : 0;
  return segments.slice(start).some((segment) => segment.startsWith("."));
}
