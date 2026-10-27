// The fixture's handlers and server functions predate PRD-145 and test other features
// through plain ctx.body, ctx.query and rpc(fn). Schemas required by default would stop
// its build; PRD-145's own e2e coverage adds schemas where it is the subject.
//
// PRD-150: fast start builds email links only on server.origin, so the built-app suite
// passes the port it serves on.
const origin = process.env.FAST_E2E_ORIGIN;

export default { validation: "optional", ...(origin ? { server: { origin } } : {}) };
