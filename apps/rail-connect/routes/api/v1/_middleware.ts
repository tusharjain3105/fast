import { cors } from "@fast/core/server";

// The public read API: any origin may read it, nobody may send credentials to it.
export default cors({ origin: "*", methods: ["GET"] });
