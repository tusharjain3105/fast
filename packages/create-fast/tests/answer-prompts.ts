import type { FileSink } from "bun";

export interface Answer {
  /** Text of the question, as it is drawn: the keys are typed once it is on screen. */
  question: string;
  keys: string;
}

/**
 * Reads all of `stdout`, typing each answer once its question has been drawn, the way a person
 * would. A fixed sleep per answer raced a slow start under parallel load. With `end`, stdin is
 * closed after the last answer, so a question nobody answers fails the run instead of hanging it.
 * Returns the output.
 */
export async function answerPrompts(
  stdout: ReadableStream<Uint8Array>,
  stdin: FileSink,
  answers: Answer[],
  options: { end: boolean },
): Promise<string> {
  const decoder = new TextDecoder();
  let output = "";
  // Only output drawn after the previous answer counts, so a question's own redraw is not taken
  // for the next one.
  let since = 0;
  let next = 0;
  if (options.end && answers.length === 0) await stdin.end();
  for await (const chunk of stdout) {
    output += decoder.decode(chunk, { stream: true });
    while (next < answers.length && output.indexOf(answers[next]?.question ?? "", since) !== -1) {
      since = output.length;
      stdin.write(answers[next]?.keys ?? "");
      stdin.flush();
      next += 1;
      if (options.end && next === answers.length) await stdin.end();
    }
  }
  return output + decoder.decode();
}
