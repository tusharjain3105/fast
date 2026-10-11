// Pure formatting for Studio's views. No browser globals, so it is unit-tested.

export function ms(value: number): string {
  if (value >= 1000) return `${(value / 1000).toFixed(1)}s`;
  if (value >= 100) return `${Math.round(value)}ms`;
  if (value >= 10) return `${value.toFixed(0)}ms`;
  if (value < 0.05) return "<0.1ms";
  return `${value.toFixed(1)}ms`;
}

export function bytes(value: number): string {
  if (value >= 1024 * 1024) return `${(value / 1024 / 1024).toFixed(1)} MB`;
  if (value >= 1024) return `${Math.round(value / 1024)} KB`;
  return `${value} B`;
}

export function ago(epochMs: number, now: number = Date.now()): string {
  const seconds = Math.max(0, Math.round((now - epochMs) / 1000));
  if (seconds < 5) return "just now";
  if (seconds < 60) return `${seconds}s ago`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min ago`;
  return `${Math.round(minutes / 60)} h ago`;
}

export function curlFor(
  method: string,
  url: string,
  headers: Record<string, string>,
  body?: string,
): string {
  const parts = [`curl -X ${method}`];
  for (const [k, v] of Object.entries(headers)) parts.push(`-H '${k}: ${v}'`);
  if (body !== undefined && body !== "") parts.push(`-d '${body.replace(/'/g, "'\\''")}'`);
  parts.push(`'${url}'`);
  return parts.join(" ");
}
