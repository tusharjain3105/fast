// The fixture's handlers and server functions predate PRD-145 and test other features
// through plain ctx.body, ctx.query and rpc(fn). Schemas required by default would stop
// its build; PRD-145's own e2e coverage adds schemas where it is the subject.
export default { validation: "optional" };
