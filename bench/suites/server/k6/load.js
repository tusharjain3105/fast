// One route at a fixed number of connections: each VU is one keep-alive client
// sending back-to-back requests for DURATION. Driven by bench/suites/server/src/k6.ts.
import http from "k6/http";

// oxlint-disable-next-line no-undef -- k6 injects __ENV; the script runs in k6, not Node or Bun.
const env = __ENV;

export const options = {
  discardResponseBodies: true,
  summaryTrendStats: ["med", "p(99)"],
  scenarios: {
    load: {
      executor: "constant-vus",
      vus: Number(env.VUS),
      duration: env.DURATION,
    },
  },
};

const url = env.URL;
const body = env.BODY;
const params = { headers: { "content-type": "application/json" } };

export default function () {
  if (env.METHOD === "POST") http.post(url, body, params);
  else http.get(url);
}
