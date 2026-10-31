// The app's cache: in process for now; RedisAdapter is the one-line change for several
// processes (spec 12 assumes one).
import { createCache, MemoryAdapter } from "@fast/cache";

export const cache = createCache({ adapter: new MemoryAdapter({ maxEntries: 2000 }) });
