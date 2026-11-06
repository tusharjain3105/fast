import { signupCount } from "../../server/signup.server";

// How many accounts the action created: a reload after the 303 must not add one.
export function GET() {
  return { count: signupCount() };
}
