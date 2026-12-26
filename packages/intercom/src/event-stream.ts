import { quietly } from "@ownside/core/async";

/** One message of a server-sent event stream. */
export interface ServerEvent {
  data: string;
  id: string;
  type: string;
}

/** The most that one event may hold, in characters. */
const longest = 1_000_000;
const fieldLine = /^(?<name>[^:]*):? ?(?<value>.*)$/su;

/**
 * Read server-sent events with request headers, which EventSource cannot send.
 * The promise settles when the server ends the stream or the signal aborts.
 */
export const readEventStream = async (
  url: string,
  headers: Record<string, string>,
  signal: AbortSignal,
  onEvent: (event: ServerEvent) => void
) => {
  const response = await fetch(url, {
    cache: "no-store",
    headers: { Accept: "text/event-stream", ...headers },
    signal,
  });
  if (!response.ok || !response.body) {
    throw new Error(`The event stream answered ${response.status}`);
  }
  let id = "";
  let type = "";
  let data: string[] = [];
  let size = 0;
  const take = (line: string) => {
    if (!line) {
      if (data.length) {
        onEvent({ data: data.join("\n"), id, type: type || "message" });
      }
      type = "";
      data = [];
      size = 0;
      return;
    }
    const { name, value = "" } = fieldLine.exec(line)?.groups ?? {};
    if (name === "data") {
      data.push(value);
      size += value.length;
    } else if (name === "event") {
      type = value;
    } else if (name === "id") {
      id = value;
    }
  };
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  /** Pieces of the line that has not ended yet. */
  let rest: string[] = [];
  let open = 0;
  for (;;) {
    // oxlint-disable-next-line no-await-in-loop -- Each piece follows the one before.
    const { done, value } = await reader.read();
    if (done) {
      return;
    }
    const [first = "", ...lines] = value.split(/\r\n|\n|\r/u);
    rest.push(first);
    open += first.length;
    const last = lines.pop();
    if (last !== undefined) {
      take(rest.join(""));
      for (const line of lines) {
        take(line);
      }
      rest = [last];
      open = last.length;
    }
    if (open + size > longest) {
      void quietly(reader.cancel());
      throw new Error("The event stream sent an event that is too long");
    }
  }
};
