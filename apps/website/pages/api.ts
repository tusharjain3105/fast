import { sse } from "@fast/core/server";

export default function handler(req: Request) {
  const url = new URL(req.url);

  if (url.pathname === "/api/events") {
    return sse(async (emit) => {
      let count = 0;
      const timer = setInterval(() => {
        count++;
        emit("message", {
          message: `Hello at ${new Date().toLocaleTimeString()}`,
          count,
        });

        if (count >= 100) {
          clearInterval(timer);
        }
      }, 1000);

      return () => {
        clearInterval(timer);
      };
    })({ request: req });
  }

  // Generic fallback if no match
  return null;
}
