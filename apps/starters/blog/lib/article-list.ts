import { state } from "@fast/core";

// Bumped after a change the home list shows, such as a like. The home page's query reads
// it, so the list refetches if the home page has loaded. A page that imported the home
// page's query instead would load the home page's module, and run its query, to do this.
export const articleListChanged = state(0);
