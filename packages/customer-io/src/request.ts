/** Send JSON as text, which needs no permission from the server first. */
export const post = async (
  address: string,
  body: string,
  keepalive: boolean,
  signal: AbortSignal
) =>
  await fetch(address, {
    body,
    headers: { "Content-Type": "text/plain" },
    keepalive,
    method: "POST",
    signal,
  });

/** Statuses that another attempt can change. */
export const isTemporary = (status: number) =>
  status === 408 || status === 429 || status >= 500;
