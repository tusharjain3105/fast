import { cors } from "@fast/core/server";

// PRD-107: any page served from localhost on another port may call /cors-api; 127.0.0.1 may not.
export default cors({ origin: /^http:\/\/localhost:\d+$/, exposeHeaders: ["x-total"] });
