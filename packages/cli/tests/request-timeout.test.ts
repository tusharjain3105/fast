import { expect, it } from "bun:test";

import { requestSignal, withDeadline } from "../src/request-timeout";

const server = { timeout() {} };
const secure = (response: Response) => response;

it("forwards client cancellation without waiting for the deadline", async () => {
  const client = new AbortController();
  const req = new Request("http://localhost/", { signal: client.signal });
  const run = withDeadline(
    5000,
    async (request) => {
      const signal = requestSignal(request);
      await new Promise<void>((done) =>
        signal.addEventListener("abort", () => done(), { once: true }),
      );
      expect(signal.reason).toBe(client.signal.reason);
      return new Response("cancelled");
    },
    secure,
  );
  const result = run(req, server);
  client.abort();
  expect(await (await result)?.text()).toBe("cancelled");
});

it("clears deadlines for completed requests and preserves thrown errors", async () => {
  const req = new Request("http://localhost/");
  let observed: AbortSignal | undefined;
  const run = withDeadline(
    10,
    async (request) => {
      observed = requestSignal(request);
      return new Response("done");
    },
    secure,
  );
  expect(await (await run(req, server))?.text()).toBe("done");
  await Bun.sleep(40);
  expect(observed?.aborted).toBe(false);
  const failure = new Error("handler failed");
  expect(() =>
    withDeadline(
      10,
      () => {
        throw failure;
      },
      secure,
    )(req, server),
  ).toThrow(failure);
});

it("settles the timeout before a cooperative abort can reject the handler", async () => {
  const run = withDeadline(
    15,
    (request) =>
      new Promise<Response>((_, reject) => {
        const signal = requestSignal(request);
        signal.addEventListener("abort", () => reject(signal.reason), { once: true });
      }),
    secure,
  );
  const response = await run(new Request("http://localhost/"), server);
  expect(response?.status).toBe(503);
});
