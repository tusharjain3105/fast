// Builds gzipped ustar archives for tests, including entries a real npm pack never makes.

export interface TarEntry {
  name: string;
  /** "0" file (default), "5" directory, "1" hardlink, "2" symlink, "3" char device, "x" pax. */
  type?: string;
  content?: string | Uint8Array;
  linkname?: string;
  /** For a "x" entry: the pax records, e.g. { path: "package/long/name.ts" }. */
  pax?: Record<string, string>;
}

function octal(value: number, width: number): string {
  return `${value.toString(8).padStart(width - 1, "0")}\0`;
}

function header(name: string, size: number, type: string, linkname = ""): Uint8Array {
  const block = new Uint8Array(512);
  const encoder = new TextEncoder();
  block.set(encoder.encode(name).slice(0, 100), 0);
  block.set(encoder.encode(octal(0o644, 8)), 100);
  block.set(encoder.encode(octal(0, 8)), 108);
  block.set(encoder.encode(octal(0, 8)), 116);
  block.set(encoder.encode(octal(size, 12)), 124);
  block.set(encoder.encode(octal(0, 12)), 136);
  block.set(encoder.encode("        "), 148);
  block.set(encoder.encode(type), 156);
  block.set(encoder.encode(linkname).slice(0, 100), 157);
  block.set(encoder.encode("ustar\0"), 257);
  block.set(encoder.encode("00"), 263);
  let sum = 0;
  for (const byte of block) sum += byte;
  block.set(encoder.encode(`${sum.toString(8).padStart(6, "0")}\0 `), 148);
  return block;
}

function padded(bytes: Uint8Array): Uint8Array {
  const out = new Uint8Array(Math.ceil(bytes.length / 512) * 512);
  out.set(bytes);
  return out;
}

export function tarOf(entries: TarEntry[]): Uint8Array {
  const parts: Uint8Array[] = [];
  const encoder = new TextEncoder();
  for (const entry of entries) {
    let body: Uint8Array =
      typeof entry.content === "string"
        ? encoder.encode(entry.content)
        : (entry.content ?? new Uint8Array());
    if (entry.pax !== undefined) {
      const records = Object.entries(entry.pax)
        .map(([key, value]) => {
          const text = ` ${key}=${value}\n`;
          // A pax record's length counts bytes.
          const bytes = (value: string): number => encoder.encode(value).length;
          let length = bytes(text);
          while (bytes(`${length}${text}`) !== length) length = bytes(`${length}${text}`);
          return `${length}${text}`;
        })
        .join("");
      body = encoder.encode(records);
    }
    parts.push(header(entry.name, body.length, entry.type ?? "0", entry.linkname));
    if (body.length > 0) parts.push(padded(body));
  }
  parts.push(new Uint8Array(1024));
  return Bun.gzipSync(Buffer.concat(parts));
}

/** A package tarball as npm packs it: every file under `package/`. */
export function packageTarball(files: Record<string, string>): Uint8Array {
  return tarOf(
    Object.entries(files).map(([name, content]) => ({ name: `package/${name}`, content })),
  );
}
