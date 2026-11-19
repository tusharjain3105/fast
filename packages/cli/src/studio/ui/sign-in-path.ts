// Where the dev server takes Studio's sign-in tickets (PRD-154 step 4). Its own module, so the
// workbench can name it without loading the endpoint, which never reaches a production bundle.
export const SIGN_IN_PATH = "/__fast/studio/sign-in";
