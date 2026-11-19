// The page shell with this response's nonce on its inline blocks, as Fast seals it: split
// once at the three places a nonce goes, joined per response.
import { BATTERIES_SHELL_TAIL, SHELL_HEAD, SHELL_TAIL } from "../shared/page.ts";

const STYLE = "<style>";
const PRELOAD = '<link rel="modulepreload" href="/routes/ssr-00000000.js"';
const BOOT = '<script type="module" src="/.fast/dist/client-entry-00000000.js"';

function splitTail(tail: string): [string, string, string] {
  const [before, rest = ""] = tail.split(PRELOAD);
  const [between, after = ""] = rest.split(BOOT);
  return [`${before}${PRELOAD}`, `${between}${BOOT}`, after];
}

const [headBefore, headAfter = ""] = SHELL_HEAD.split(STYLE);
const bareTail = splitTail(SHELL_TAIL);
const batteriesTail = splitTail(BATTERIES_SHELL_TAIL);

export interface Shell {
  head: string;
  tail: string;
}

/** The document around a page's markup, its inline blocks carrying `nonce`. */
export function shell(nonce: string, batteries: boolean): Shell {
  const attribute = ` nonce="${nonce}"`;
  const [preload, boot, end] = batteries ? batteriesTail : bareTail;
  return {
    head: `${headBefore}<style${attribute}>${headAfter}`,
    tail: `${preload}${attribute}${boot}${attribute}${end}`,
  };
}
