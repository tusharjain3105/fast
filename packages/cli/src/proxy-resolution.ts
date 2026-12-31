import { BlockList, isIP } from "node:net";

type Protocol = "http" | "https";
type ResolvePeer = (
  peer: string,
  transport: Protocol,
  headers: Headers,
) => { ip: string; protocol: Protocol };

function canonical(address: string): string {
  if (!address.includes(":") || address.includes("%") || isIP(address) !== 6) return address;
  const normalized = new URL("http://[" + address + "]").hostname.slice(1, -1);
  const mapped = /^::ffff:([a-f0-9]+):([a-f0-9]+)$/.exec(normalized);
  if (!mapped) return normalized;
  const high = parseInt(mapped[1] ?? "", 16);
  const low = parseInt(mapped[2] ?? "", 16);
  return [high >>> 8, high & 255, low >>> 8, low & 255].join(".");
}

function invalid(): never {
  throw new Error(
    "server.trustProxy expects a nonnegative hop count, loopback or an array of CIDRs and loopback.",
  );
}

function trust(value: unknown): (address: string, hop: number) => boolean {
  if (typeof value === "number" && Number.isSafeInteger(value) && value >= 0)
    return (_, hop) => hop < value;
  const entries = value === "loopback" ? [value] : value;
  if (!Array.isArray(entries)) return invalid();
  const networks = new BlockList();
  for (const entry of entries) {
    if (entry === "loopback") {
      networks.addSubnet("127.0.0.0", 8);
      networks.addAddress("::1", "ipv6");
      continue;
    }
    if (typeof entry !== "string") return invalid();
    const [address = "", prefix = "", ...extra] = entry.split("/");
    const family = isIP(address);
    if (
      extra.length ||
      !family ||
      address.includes("%") ||
      !/^(0|[1-9]\d{0,2})$/.test(prefix) ||
      Number(prefix) > (family === 4 ? 32 : 128)
    )
      return invalid();
    networks.addSubnet(address, Number(prefix), family === 4 ? "ipv4" : "ipv6");
  }
  return (address) => networks.check(address, isIP(address) === 4 ? "ipv4" : "ipv6");
}

// Compile once per listener. Only a trusted direct peer can assert the transport.
// Require that peer to overwrite X-Forwarded-Proto with a single scheme.
export function compileProxyTrust(value: unknown): ResolvePeer {
  if (value === undefined || value === 0)
    return (ip, protocol) => ({ ip: canonical(ip), protocol });
  const accepts = trust(value);
  return (peer, transport, headers) => {
    if (!isIP(peer) || !accepts(peer, 0)) return { ip: canonical(peer), protocol: transport };
    let ip = peer;
    const chain = headers.get("x-forwarded-for")?.split(",") ?? [];
    for (let hop = 0; hop < chain.length; hop++) {
      if (hop > 0 && !accepts(ip, hop)) break;
      const next = chain[chain.length - hop - 1]?.trim();
      if (!next || !isIP(next) || next.includes("%")) break;
      ip = next;
    }
    const scheme = headers.get("x-forwarded-proto")?.toLowerCase();
    return {
      ip: canonical(ip),
      protocol: scheme === "https" || scheme === "http" ? scheme : transport,
    };
  };
}

/** Read the server block consistently with the CLI's other server settings. */
export function readProxyTrust(server: unknown): ResolvePeer {
  return compileProxyTrust((server as { trustProxy?: unknown } | undefined)?.trustProxy);
}
