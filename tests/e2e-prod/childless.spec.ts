// A childless component's children in a built app: the production client bundle
// compiles JSX to jsx(), not the jsxDEV() the server and `fast dev` use.
import { childlessCases } from "../e2e/childless-cases";

childlessCases();
