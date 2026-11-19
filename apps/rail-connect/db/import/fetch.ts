import { existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";

const SOURCE = "https://raw.githubusercontent.com/datameet/railways/master";
export const CACHE_DIR = join(import.meta.dir, ".cache");
const FILES = ["stations.json", "trains.json", "schedules.json"] as const;

/** Downloads the datameet files once; later runs reuse the cache. */
export async function fetchDatameet(dir: string = CACHE_DIR): Promise<string> {
  mkdirSync(dir, { recursive: true });
  for (const file of FILES) {
    const target = join(dir, file);
    if (existsSync(target)) continue;
    const response = await fetch(`${SOURCE}/${file}`);
    if (!response.ok) throw new Error(`datameet: ${file} answered ${response.status}`);
    await Bun.write(target, response);
  }
  return dir;
}
