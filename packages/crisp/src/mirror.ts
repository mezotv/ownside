import type { Fields } from "@ownside/core/values";

const partLength = 500_000;

const toBase64 = (bytes: Uint8Array) => {
  let text = "";
  for (let start = 0; start < bytes.length; start += 32_768) {
    text += String.fromCodePoint(...bytes.subarray(start, start + 32_768));
  }
  return btoa(text);
};
const compress = async (text: string) => {
  const packed = new Blob([text])
    .stream()
    .pipeThrough(new CompressionStream("deflate-raw"));
  return toBase64(new Uint8Array(await new Response(packed).arrayBuffer()));
};

export interface RecordedEvent {
  type: number;
}

/** Send recorded page events in order, compressed and split into parts. */
export const createMirror = (send: (part: Fields) => void) => {
  let chunk = 0;
  let queue = Promise.resolve();
  const deliver = async (
    action: string,
    text: string,
    index: number,
    previous: Promise<void>
  ) => {
    await previous;
    let encoding: string | null = null;
    let content = text;
    try {
      content = await compress(text);
      encoding = "drb64";
    } catch {
      // Older browsers cannot compress. The service also reads plain text.
    }
    const end = Math.max(0, Math.ceil(content.length / partLength) - 1);
    for (let part = 0; part <= end; part += 1) {
      const start = part * partLength;
      send({
        args: content.slice(start, start + partLength),
        chunk: index,
        encoding,
        end,
        f: action,
        part,
      });
    }
  };
  return (
    action: "applyChanged" | "initialize",
    events: readonly RecordedEvent[]
  ) => {
    queue = deliver(action, JSON.stringify(events), chunk, queue);
    chunk += 1;
  };
};
