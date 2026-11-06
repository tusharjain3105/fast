// Imported first by a bundled server's boot module, ahead of env.ts and the routes: their
// defineEnv() calls record problems instead of throwing, and `fast start` lists them all.
import { _envState } from "./index";

_envState().mode = "defer";
