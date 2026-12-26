import type { Fields } from "@ownside/core/values";
import { fieldsOf, parseValue } from "@ownside/core/values";

import { camelize } from "../../forms/data.js";
import { quietly } from "../quietly.js";

/** One event of a reply that the service sends in pieces. */
export interface StreamEvent {
  data: Fields;
  name: string;
}

const readBlock = (block: string): StreamEvent | undefined => {
  let name = "message";
  const lines: string[] = [];
  for (const line of block.split("\n")) {
    const [, field, value = ""] =
      /^(?<field>[^:]*)(?:: ?(?<value>.*))?$/u.exec(line) ?? [];
    if (field === "event") {
      name = value;
    } else if (field === "data") {
      lines.push(value);
    }
  }
  return lines.length > 0
    ? { data: fieldsOf(camelize(parseValue(lines.join("\n")))), name }
    : undefined;
};

const longestEvent = 1_000_000;

/** Read the events of a reply as they come in. */
// oxlint-disable-next-line func-style, jsdoc/require-yields -- Only a function can be a generator, and its type says what it yields.
export async function* readEvents(
  body: ReadableStream<Uint8Array>
): AsyncGenerator<StreamEvent> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let rest = "";
  try {
    for (;;) {
      // oxlint-disable-next-line no-await-in-loop -- Each part follows the last one.
      const { done, value } = await reader.read();
      rest += decoder.decode(value, { stream: !done });
      // A line break can arrive in two halves, so a last "\r" waits for more.
      const isSplit = !done && rest.endsWith("\r");
      const text = (isSplit ? rest.slice(0, -1) : rest).replaceAll(
        /\r\n?/gu,
        "\n"
      );
      const blocks = text.split("\n\n");
      rest = done ? "" : `${blocks.pop() ?? ""}${isSplit ? "\r" : ""}`;
      if (rest.length > longestEvent) {
        throw new Error("An event of the reply is too long.");
      }
      for (const block of blocks) {
        const event = readBlock(block);
        if (event) {
          yield event;
        }
      }
      if (done) {
        return;
      }
    }
  } finally {
    await quietly(reader.cancel());
  }
}
