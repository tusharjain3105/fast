type Publisher = (topic: string, frame: string) => void;

let publisher: Publisher | null = null;

/** Installed by the server once it listens. */
export function _setPublisher(next: Publisher | null): void {
  publisher = next;
}

/**
 * Sends `message` as JSON to every socket joined to `topic`, from any handler,
 * loader or rpc, with no socket in hand. False when no server is listening
 * (tests, builds, the browser).
 */
export function publish(topic: string, message: unknown): boolean {
  if (publisher === null) return false;
  publisher(topic, JSON.stringify(message));
  return true;
}
