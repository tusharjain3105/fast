// Preloaded by profile.ts only: Bun writes a CPU profile on exit, not when a signal kills it,
// and `fast start` with no health route or shutdown task leaves SIGINT to the default.
process.on("SIGINT", () => process.exit(0));
