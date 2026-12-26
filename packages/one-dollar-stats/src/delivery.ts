import { tryBeacon } from "@ownside/core/transport";

const queryLimit = 1500;

const encode = (text: string) => {
  const bytes = new TextEncoder().encode(text);
  let binary = "";
  for (const byte of bytes) {
    binary += String.fromCodePoint(byte);
  }
  return btoa(binary);
};

const loadImage = async (signal: AbortSignal, url: string) => {
  const { promise, resolve } = Promise.withResolvers<boolean>();
  const image = new Image(1, 1);
  image.addEventListener("load", () => resolve(true), { signal });
  image.addEventListener("error", () => resolve(false), { signal });
  signal.addEventListener("abort", () => resolve(false), { once: true });
  image.src = url;
  return await promise;
};

/** Send an event in the query, or as plain JSON when it is long. Resolves to the outcome. */
export const deliver = async (
  signal: AbortSignal,
  url: string,
  payload: string
) => {
  const data = encode(payload);
  if (data.length > queryLimit) {
    if (tryBeacon(url, payload)) {
      return true;
    }
    try {
      const response = await fetch(url, {
        body: payload,
        credentials: "omit",
        keepalive: true,
        method: "POST",
        signal,
      });
      return response.ok;
    } catch {
      return false;
    }
  }
  const address = `${url}?data=${data}`;
  try {
    await fetch(address, {
      credentials: "omit",
      keepalive: true,
      method: "GET",
      mode: "no-cors",
      signal,
    });
    return true;
  } catch {
    // A content policy can block fetch and still allow images.
    return signal.aborted ? false : await loadImage(signal, address);
  }
};
