export interface PageRequest {
  /** Text, or bytes and forms for services that take uploads. */
  body?: XMLHttpRequestBodyInit;
  credentials?: boolean;
  headers?: Record<string, string>;
  /** End the request when the reply has more bytes. Its status is then 0. */
  longest?: number;
  method?: "GET" | "POST" | "PUT";
  signal?: AbortSignal;
  url: string | URL;
}

/**
 * Read the text of a reply. Undefined means that it is longer than the limit in
 * bytes, or that the signal ended the reading.
 */
export const replyText = async (
  response: Response,
  longest: number,
  signal?: AbortSignal
) => {
  if (!response.body) {
    return await response.text();
  }
  const reader = response.body.getReader();
  const cancel = async () => {
    try {
      await reader.cancel();
    } catch {
      // The stream has failed already.
    }
  };
  signal?.addEventListener("abort", cancel, { once: true });
  const decoder = new TextDecoder();
  let size = 0;
  let text = "";
  try {
    let part = await reader.read();
    while (!part.done) {
      size += part.value.length;
      if (size > longest || signal?.aborted) {
        void cancel();
        return;
      }
      text += decoder.decode(part.value, { stream: true });
      // oxlint-disable-next-line no-await-in-loop -- the parts of a stream come in order
      part = await reader.read();
    }
    return signal?.aborted ? undefined : text + decoder.decode();
  } finally {
    signal?.removeEventListener("abort", cancel);
  }
};

/**
 * Send a request through XMLHttpRequest. Vendors that predate fetch rely on its
 * header defaults. The promise always resolves; a network failure or
 * an address or header that the browser refuses has status 0.
 * Nothing is sent when the signal is already aborted.
 */
export const request = ({
  body,
  credentials = false,
  headers = {},
  longest = Number.POSITIVE_INFINITY,
  method = "POST",
  signal,
  url,
}: PageRequest) => {
  const { promise, resolve } = Promise.withResolvers<{
    status: number;
    text: string;
  }>();
  if (signal?.aborted) {
    resolve({ status: 0, text: "" });
    return promise;
  }
  const xhr = new XMLHttpRequest();
  const cancel = () => xhr.abort();
  const settle = () => {
    signal?.removeEventListener("abort", cancel);
    resolve({ status: xhr.status, text: xhr.responseText });
  };
  try {
    xhr.open(method, url);
    xhr.withCredentials = credentials;
    for (const [name, value] of Object.entries(headers)) {
      xhr.setRequestHeader(name, value);
    }
    xhr.addEventListener("progress", ({ loaded }) => {
      if (loaded > longest) {
        cancel();
      }
    });
    xhr.addEventListener("loadend", settle);
    signal?.addEventListener("abort", cancel, { once: true });
    xhr.send(body ?? null);
  } catch {
    signal?.removeEventListener("abort", cancel);
    resolve({ status: 0, text: "" });
  }
  return promise;
};
