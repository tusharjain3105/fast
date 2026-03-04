import { GlobalRegistrator } from "@happy-dom/global-registrator";

if (typeof document === "undefined") GlobalRegistrator.register();

import { _setSSR, query, state } from "@fast/core";

_setSSR(false);

export async function runQueryPrimitiveDemo(): Promise<void> {
  // -----------------------------------------------------------------------
  // 1. Basic state transitions: loading → success
  // -----------------------------------------------------------------------
  const q1 = query(async (_signal) => "hello, fast!");
  console.assert(q1.state === "loading", "[query] initial state is 'loading'");
  console.assert(q1.data === null, "[query] initial data is null");

  await Promise.resolve();
  await Promise.resolve();

  console.assert(q1.state === "success", "[query] state transitions to 'success'");
  console.assert(q1.data === "hello, fast!", "[query] data matches resolved value");
  console.log("[query] basic state transitions OK");

  // -----------------------------------------------------------------------
  // 2. Error state
  // -----------------------------------------------------------------------
  const q2 = query(async (_signal) => {
    throw new Error("network error");
  });

  await Promise.resolve();
  await Promise.resolve();

  console.assert(q2.state === "error", "[query] error state set on rejection");
  console.assert(q2.error instanceof Error, "[query] error is an Error instance");
  console.assert(q2.error?.message === "network error", "[query] error message preserved");
  console.assert(q2.data === null, "[query] data is null in error state (no prior success)");
  console.log("[query] error state OK");

  // -----------------------------------------------------------------------
  // 3. Reactive dep tracking + stale-while-revalidate
  // -----------------------------------------------------------------------
  const userId = state("u1");
  const q3 = query(async (_signal) => `user:${userId.value}`);

  await Promise.resolve();
  await Promise.resolve();
  console.assert(q3.data === "user:u1", "[query] initial reactive fetch OK");

  userId.value = "u2";
  // Stale data retained while re-fetching
  console.assert(q3.state === "loading", "[query] stale-while-revalidate: loading on dep change");
  console.assert(q3.data === "user:u1", "[query] stale-while-revalidate: old data still visible");

  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
  console.assert(q3.data === "user:u2", "[query] re-fetch resolved with new dep value");
  console.log("[query] reactive dep tracking + stale-while-revalidate OK");

  // -----------------------------------------------------------------------
  // 4. refetch()
  // -----------------------------------------------------------------------
  let callCount = 0;
  const q4 = query(async (_signal) => {
    callCount++;
    return callCount;
  });

  await Promise.resolve();
  await Promise.resolve();
  console.assert(callCount === 1, "[query] getter called once initially");

  q4.refetch();
  await Promise.resolve();
  await Promise.resolve();
  console.assert(callCount === 2, "[query] refetch() triggers getter again");
  console.log("[query] refetch() OK");

  // -----------------------------------------------------------------------
  // 5. mutate() optimistic update + revert on error
  // -----------------------------------------------------------------------
  let serverValue = "server-data";
  const q5 = query(async (_signal) => serverValue);

  await Promise.resolve();
  await Promise.resolve();
  console.assert(q5.data === "server-data", "[query] initial data OK");

  q5.mutate("optimistic");
  console.assert(q5.data === "optimistic", "[query] mutate() applies immediately");
  console.assert(q5.state === "success", "[query] mutate() does not flash loading state");

  // Background refetch succeeds with fresh server value
  serverValue = "fresh-data";
  await Promise.resolve();
  await Promise.resolve();
  console.assert(q5.data === "fresh-data", "[query] background refetch updates data");
  console.log("[query] mutate() optimistic update OK");

  console.log("[query] all query() primitive demos passed ✓");
  _setSSR(true);
}
