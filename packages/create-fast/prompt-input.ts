// prompts gives every question its own readline on stdin and drops whatever a read carried past
// that question's Enter. One read can carry several answers: piped answers, a paste, or keys typed
// before a slow start drew the question. Every answer after the first was lost and the run ended
// with "stdin closed". So stdin is read here, split into keys, and each question is handed keys
// one at a time until it is answered; the rest wait for the next question.

import { PassThrough } from "node:stream";

// CRLF is one Enter; CSI and SS3 sequences (arrow keys) stay whole; ESC and one character is a
// meta key; anything else is one character.
const KEY = /\r\n|\x1b\[[0-9;?]*[ -/]*[@-~]|\x1bO.|\x1b[^[O]?|[\s\S]/gu;

export function splitKeys(text: string): string[] {
  return text.match(KEY) ?? [];
}

export interface KeyFeed {
  /** Runs one question on its own input stream, feeding it queued keys until it settles. */
  question<T>(ask: (input: NodeJS.ReadableStream) => Promise<T>): Promise<T>;
}

function nextTurn(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve));
}

// The question's stream stands in for the terminal, so prompts' raw mode reaches the real one.
function questionStream(stdin: NodeJS.ReadStream): PassThrough {
  const input = new PassThrough();
  if (stdin.isTTY !== true) return input;
  return Object.assign(input, {
    isTTY: true,
    setRawMode(mode: boolean): PassThrough {
      stdin.setRawMode(mode);
      return input;
    },
  });
}

/** `onExhausted` runs when stdin has ended with a question still open and no keys left. */
export function keyFeed(stdin: NodeJS.ReadStream, onExhausted: () => never): KeyFeed {
  const pending: string[] = [];
  let ended = false;
  let listening = false;
  let wake: (() => void) | null = null;

  function wakeUp(): void {
    const resolve = wake;
    wake = null;
    resolve?.();
  }

  function listen(): void {
    if (listening) {
      stdin.resume();
      return;
    }
    listening = true;
    stdin.setEncoding("utf8");
    stdin.on("data", (chunk: string) => {
      pending.push(...splitKeys(chunk));
      wakeUp();
    });
    stdin.once("end", () => {
      ended = true;
      wakeUp();
    });
  }

  async function question<T>(ask: (input: NodeJS.ReadableStream) => Promise<T>): Promise<T> {
    const input = questionStream(stdin);
    let settled = false;
    const answer = ask(input);
    const settle = (): void => {
      settled = true;
      wakeUp();
    };
    answer.then(settle, settle);
    listen();
    try {
      while (!settled) {
        if (pending.length === 0) {
          if (ended) onExhausted();
          await new Promise<void>((resolve) => {
            wake = resolve;
          });
          continue;
        }
        // A key written before the question listens would sit in its stream and die with it.
        if (input.listenerCount("keypress") === 0) {
          await nextTurn();
          continue;
        }
        input.write(pending.shift());
        // The question takes the key, and closes on its Enter, before the next key is offered.
        await nextTurn();
      }
      return await answer;
    } finally {
      // Paused, stdin no longer holds the process open once the last question is answered.
      stdin.pause();
    }
  }

  return { question };
}
