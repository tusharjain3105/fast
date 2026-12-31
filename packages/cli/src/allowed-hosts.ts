import { isIPv6 } from "node:net";
import { hostname, networkInterfaces } from "node:os";

function nameOf(value: string): string | null {
  if (
    value.startsWith("[") &&
    value.endsWith("]") &&
    isIPv6(value.slice(1, -1)) &&
    !value.includes("%")
  ) {
    return new URL("http://" + value).hostname;
  }
  const name = value.toLowerCase().replace(/\.$/, "");
  return name.length <= 253 &&
    name.split(".").every((label) => /^[a-z0-9_](?:[a-z0-9_-]{0,61}[a-z0-9_])?$/.test(label))
    ? name
    : null;
}

export function readAllowedHosts(value: unknown): Set<string> | null {
  if (value === false) return null;
  const names = new Set<string>();
  if (Array.isArray(value)) {
    for (const entry of value) {
      const name = typeof entry === "string" ? nameOf(entry) : null;
      if (!name)
        throw new Error(
          "fast.config.ts server.allowedHosts expects hostnames without ports or schemes.",
        );
      names.add(name);
    }
    return names;
  }
  throw new Error("fast.config.ts server.allowedHosts must be an array of hostnames or false.");
}

function localNames(): Set<string> {
  const names = new Set(["localhost", "127.0.0.1", "[::1]"]);
  const machine = nameOf(hostname());
  if (machine) {
    names.add(machine);
    names.add(machine.split(".")[0] + ".local");
  }
  try {
    for (const addresses of Object.values(networkInterfaces())) {
      for (const { address } of addresses ?? []) {
        const name = nameOf(address.includes(":") ? "[" + address + "]" : address);
        if (name) names.add(name);
      }
    }
  } catch {
    // Some sandboxes deny interface enumeration. Keep the narrower local list.
  }
  return names;
}

export function hostCheck(server: unknown, dev: boolean): ((req: Request) => boolean) | undefined {
  const value = (server as { allowedHosts?: unknown } | undefined)?.allowedHosts;
  const names = value === undefined ? (dev ? localNames() : null) : readAllowedHosts(value);
  if (!names) return undefined;
  return (req) => {
    const host = req.headers.get("host") ?? "";
    const port = /:(\d{1,5})$/.exec(host);
    if (port && Number(port[1]) > 65535) return false;
    const name = nameOf(port ? host.slice(0, port.index) : host);
    return name !== null && names.has(name);
  };
}
