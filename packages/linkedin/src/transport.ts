import { tryBeacon } from "@ownside/core/transport";

import { endpoint } from "./protocol.js";

const contentType = "text/plain;charset=UTF-8";
interface Body {
  format: "g" | "b" | "a";
  text: string;
}

const plain = (json: string): Body => {
  try {
    return { format: "b", text: btoa(json) };
  } catch {
    return { format: "a", text: json };
  }
};

const compressed = async (json: string): Promise<Body> => {
  try {
    const stream = new Response(json).body;
    if (stream && globalThis.CompressionStream) {
      const compressedStream = stream.pipeThrough(
        new CompressionStream("gzip")
      );
      const bytes = new Uint8Array(
        await new Response(compressedStream).arrayBuffer()
      );
      let binary = "";
      for (let index = 0; index < bytes.length; index += 16_384) {
        binary += String.fromCodePoint(
          ...bytes.subarray(index, index + 16_384)
        );
      }
      return { format: "g", text: btoa(binary) };
    }
  } catch {
    return plain(json);
  }
  return plain(json);
};

const beacon = (url: string, text: string) =>
  tryBeacon(url, new Blob([text], { type: contentType }));
export const deliver = async (
  json: string,
  immediate: boolean,
  inApp: boolean,
  enabled: () => boolean,
  sent: () => void,
  signal: AbortSignal
) => {
  const { format, text } = immediate ? plain(json) : await compressed(json);
  if (!enabled()) {
    return;
  }
  const url = (medium: string) =>
    `${endpoint}/wa/?medium=${medium}&fmt=${format}`;
  if (immediate && beacon(url("beacon"), text)) {
    return;
  }
  if (!immediate) {
    sent();
  }
  try {
    if ("keepalive" in Request.prototype) {
      const response = await fetch(url("fetch"), {
        body: text,
        credentials: inApp ? "same-origin" : "include",
        headers: { Accept: "*", "Content-Type": contentType },
        keepalive: true,
        method: "POST",
        signal,
      });
      if (response.ok) {
        return;
      }
    }
  } catch {
    // Keep trying the remaining supported transports.
  }
  if (!enabled() || beacon(url("beacon"), text)) {
    return;
  }
  const xhr = new XMLHttpRequest();
  xhr.open("POST", url("xhr"), true);
  xhr.timeout = 10_000;
  xhr.withCredentials = !inApp;
  xhr.setRequestHeader("Content-Type", contentType);
  xhr.setRequestHeader("Accept", "*");
  const cancel = () => xhr.abort();
  const settle = () => signal.removeEventListener("abort", cancel);
  signal.addEventListener("abort", cancel, { once: true });
  xhr.addEventListener("loadend", settle, { once: true });
  try {
    xhr.send(text);
  } catch (error) {
    settle();
    throw error;
  }
};
