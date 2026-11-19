// @refresh reload
import { mount, StartClient } from "@solidjs/start/client";

// oxlint-disable-next-line typescript/no-non-null-assertion -- entry-server renders #app.
mount(() => <StartClient />, document.getElementById("app")!);
