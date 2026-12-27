export const tryBeacon = (
  url: string | URL,
  body?: BodyInit,
  nav: Pick<Navigator, "sendBeacon"> = navigator
) => {
  try {
    return nav.sendBeacon(url, body);
  } catch {
    return false;
  }
};

/** Browsers refuse larger bodies while a page closes. */
const largestClosingBody = 60_000;

/** The page's address can identify a visitor, so a request names only its origin. */
export const originOnly = "strict-origin";

/**
 * Send a request that outlives the page and names only its origin in the
 * Referer header. A beacon always follows the page's own policy. Returns false
 * for a request that cannot start. The browser can also refuse one later, for
 * example when all open requests together are too large. `onFailure` runs then.
 */
export const privateBeacon = (
  url: string,
  body?: string | Blob,
  onFailure?: () => void
) => {
  // Firefox before version 133 has only beacons.
  if (!("keepalive" in Request.prototype)) {
    return tryBeacon(url, body);
  }
  if (body !== undefined && new Blob([body]).size > largestClosingBody) {
    return false;
  }
  const send = async () => {
    try {
      await fetch(url, {
        body: body ?? null,
        credentials: "include",
        keepalive: true,
        method: "POST",
        mode: "no-cors",
        referrerPolicy: originOnly,
      });
    } catch {
      onFailure?.();
    }
  };
  void send();
  return true;
};
