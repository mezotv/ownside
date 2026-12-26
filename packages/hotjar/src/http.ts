import { pause, quietly } from "@ownside/core/async";
import { request } from "@ownside/core/request";
import { gzipOrText } from "@ownside/replay/compress";

const firstRetry = 4000;
const mostRetries = 5;
export const plainText = { "Content-Type": "text/plain; charset=UTF-8" };

export const isAccepted = (status: number) => status >= 200 && status < 300;

/** Send one frame. Each retry waits three times longer than the one before. */
export const postFrame = async (
  signal: AbortSignal,
  url: string,
  body: string,
  attempt = 0
): Promise<void> => {
  const { status } = await request({ body, headers: plainText, signal, url });
  if (isAccepted(status) || attempt === mostRetries || signal.aborted) {
    return;
  }
  await quietly(pause(signal, firstRetry * 3 ** attempt));
  if (!signal.aborted) {
    await postFrame(signal, url, body, attempt + 1);
  }
};

const upload = async (
  signal: AbortSignal,
  url: string,
  body: string | Uint8Array<ArrayBuffer>
) => {
  try {
    const response = await fetch(url, {
      body,
      credentials: "omit",
      headers: plainText,
      method: "POST",
      signal,
    });
    return { status: response.status, text: await response.text() };
  } catch {
    return { status: 0, text: "" };
  }
};

/**
 * Upload the first snapshot of a page, compressed when the browser can do that.
 * Sites that stream over HTTP get it without compression and without a site ID.
 */
export const uploadContent = async (
  signal: AbortSignal,
  host: string,
  siteId: number | undefined,
  text: string
) => {
  if (siteId === undefined) {
    return upload(signal, `https://${host}/`, text);
  }
  const { body, encoding } = await gzipOrText(text);
  const url = `https://${host}/?site_id=${siteId}`;
  const reply = await upload(signal, encoding ? `${url}&gzip=1` : url, body);
  // Hotjar reports a damaged upload in a list, as [null, "gzip error"].
  const damaged =
    encoding && reply.status === 207 && reply.text.includes('"gzip error"');
  return damaged ? upload(signal, url, text) : reply;
};
