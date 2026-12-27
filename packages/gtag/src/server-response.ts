import { originOnly } from "@ownside/core/transport";
import { fieldsOf, isText, listOf, parseFields } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import { isWebAddress } from "./values.js";

const boundary = "\n\n";

const instructionOf = (message: string): Fields | undefined => {
  const [header = "", body = ""] = message.split("\n");
  return header.startsWith("event: message") && body.startsWith("data: ")
    ? parseFields(body.slice(6))
    : undefined;
};

/** Replace names such as `${transport_url}` in an address. */
const templates = (endpoint: string) => {
  const { hostname, pathname, protocol } = new URL(endpoint, location.href);
  const path = pathname.replace(/\/g\/collect$/u, "");
  const values = new Map([
    ["encoded_path", encodeURIComponent(path || "/")],
    ["transport_url", `${protocol}//${hostname}${path}`],
  ]);
  return (url: string) =>
    url.replaceAll(
      /\$\{(?<name>[^}]+)\}/gu,
      (match, name: string) => values.get(name) ?? match
    );
};

const request = async (url: string) => {
  if (!isWebAddress(url)) {
    return false;
  }
  try {
    await fetch(url, {
      credentials: "include",
      keepalive: true,
      mode: "no-cors",
      referrerPolicy: originOnly,
    });
    return true;
  } catch {
    return false;
  }
};

/** Follow the requests that a server container asks the browser to make. */
export const followInstructions = async (
  response: Response,
  endpoint: string,
  signal: AbortSignal
) => {
  const reader = response.body?.getReader();
  if (!response.ok || !reader) {
    return;
  }
  const fill = templates(endpoint);
  const follow = async (instruction: Fields): Promise<void> => {
    const options = fieldsOf(instruction.options);
    const urls = [
      ...listOf(instruction.send_pixel),
      ...listOf(instruction.fetch),
    ].filter((url) => isText(url));
    await Promise.all(
      urls.map(async (url) => {
        const delivered = await request(fill(url));
        if (!delivered && isText(options.fallback_url) && !signal.aborted) {
          await request(fill(options.fallback_url));
        }
      })
    );
  };
  const cancel = async () => {
    try {
      await reader.cancel();
    } catch {
      // The response has already failed.
    }
  };
  signal.addEventListener("abort", cancel, { once: true });
  const decoder = new TextDecoder();
  const work: Promise<void>[] = [];
  let text = "";
  const read = async (): Promise<void> => {
    const { done, value } = await reader.read();
    text += decoder.decode(value, { stream: !done });
    const messages = text.split(boundary);
    text = messages.pop() ?? "";
    for (const message of messages) {
      const instruction = instructionOf(message);
      if (instruction && !signal.aborted) {
        work.push(follow(instruction));
      }
    }
    if (!done && !signal.aborted) {
      await read();
    }
  };
  try {
    if (signal.aborted) {
      await cancel();
    }
    await read();
  } finally {
    signal.removeEventListener("abort", cancel);
  }
  await Promise.all(work);
};
