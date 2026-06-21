// Client-side reactivity bridge. Installs the graph collector into the engine and
// streams the live graph to the Studio dev server over a WebSocket (initial snapshot,
// then batched diffs). Dev-only: only invoked when the dev server injects the
// __FAST_DEVTOOLS__ flag, so it is never bundled into production.

import { _installDevtools } from "../reactivity/devtools-hooks";
import { createReactivityGraph, type GraphDiff } from "./graph";

export function startReactivityBridge(wsUrl: string): void {
  if (typeof window === "undefined" || typeof WebSocket === "undefined") return;

  // Coalesce graph changes to one flush per frame so an update storm can't starve
  // the main thread; fall back to a timer where rAF is unavailable.
  const scheduleFlush =
    typeof requestAnimationFrame !== "undefined"
      ? (cb: () => void) => {
          requestAnimationFrame(cb);
        }
      : (cb: () => void) => {
          setTimeout(cb, 16);
        };

  const graph = createReactivityGraph({ scheduleFlush });
  // Install BEFORE the app's components run so their signals register on creation.
  _installDevtools(graph);

  let socket: WebSocket | null = null;
  try {
    socket = new WebSocket(wsUrl);
  } catch {
    return; // Studio not reachable — instrumentation stays local, no-op.
  }

  socket.onopen = () => {
    // The snapshot reflects everything created so far; diffs that fired before this
    // point are already included, so we don't replay the (now stale) queued ones.
    const { nodes, edges } = graph.snapshot();
    socket?.send(JSON.stringify({ type: "snapshot", nodes, edges }));
  };

  graph.subscribe((diffs: GraphDiff[]) => {
    if (socket && socket.readyState === WebSocket.OPEN) {
      socket.send(JSON.stringify({ type: "diffs", diffs }));
    }
  });
}
