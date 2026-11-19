// A local npm registry for tests: package metadata and tarballs, nothing else.
import { sri512 } from "../../src/autopatch/patch-store";

export interface RegistryVersion {
  tarball: Uint8Array;
  /** Override what the metadata says, to test a registry that disagrees with the feed. */
  integrity?: string;
  tarballUrl?: string;
}

export interface Registry {
  url: string;
  publish(name: string, version: string, entry: RegistryVersion): void;
  requests: string[];
  stop(): void;
}

export function startRegistry(): Registry {
  const packages = new Map<string, Map<string, RegistryVersion>>();
  const requests: string[] = [];
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch(req): Response {
      const path = decodeURIComponent(new URL(req.url).pathname);
      requests.push(path);
      const tarball = /^\/tarballs\/(.+)-(\d+\.\d+\.\d+)\.tgz$/.exec(path);
      if (tarball !== null) {
        const entry = packages.get(`@fast/${tarball[1]}`)?.get(tarball[2] ?? "");
        return entry === undefined
          ? new Response("not found", { status: 404 })
          : new Response(new Uint8Array(entry.tarball), {
              headers: { "content-type": "application/octet-stream" },
            });
      }
      const versions = packages.get(path.slice(1));
      if (versions === undefined) return new Response("not found", { status: 404 });
      const origin = `http://127.0.0.1:${server.port}`;
      const latest = [...versions.keys()].sort((a, b) => Bun.semver.order(a, b)).at(-1);
      return Response.json({
        name: path.slice(1),
        "dist-tags": latest === undefined ? {} : { latest },
        versions: Object.fromEntries(
          [...versions].map(([version, entry]) => [
            version,
            {
              name: path.slice(1),
              version,
              dist: {
                tarball:
                  entry.tarballUrl ??
                  `${origin}/tarballs/${path.slice(1).replace("@fast/", "")}-${version}.tgz`,
                integrity: entry.integrity ?? sri512(entry.tarball),
              },
            },
          ]),
        ),
      });
    },
  });
  return {
    url: `http://127.0.0.1:${server.port}`,
    publish(name, version, entry): void {
      const versions = packages.get(name) ?? new Map<string, RegistryVersion>();
      versions.set(version, entry);
      packages.set(name, versions);
    },
    requests,
    stop: () => void server.stop(true),
  };
}
