import { sse } from "@fast/core/server";

import { dashboardFor } from "../../../server/admin/dashboard.server";
import { accountFromRequest } from "../../../server/auth/session.server";

const EVERY_MS = 5_000;
const STREAM_MAX_MS = 30 * 60_000;

// The zone dashboard's numbers, now and every 5 seconds. The (admin) middleware has already
// refused anyone who is not staff; the account is read again for its role and zone.
export const GET = sse(async (emit, { request, close }) => {
  const account = await accountFromRequest(request);
  if (account === null || (account.role !== "operator" && account.role !== "admin")) {
    close();
    return () => {};
  }
  const staff = { id: account.id, role: account.role, zone: account.zone };
  const send = (): void => emit("dashboard", dashboardFor(staff));
  send();
  const timer = setInterval(send, EVERY_MS);
  const limit = setTimeout(close, STREAM_MAX_MS);
  return () => {
    clearInterval(timer);
    clearTimeout(limit);
  };
});
