import { readStorage, writeStorage } from "@ownside/core/storage";
import type { Fields } from "@ownside/core/values";

import { isMobile } from "../forms/device.js";

const uuid = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/u;
const visitorKey = "kl-uid";

/** Klaviyo's reviews have their own random ID per browser. */
const visitorId = () => {
  const stored = readStorage("localStorage", visitorKey);
  if (stored && uuid.test(stored)) {
    return stored;
  }
  const fresh =
    globalThis.crypto?.randomUUID?.() ?? "00000000-0000-4000-8000-000000000000";
  writeStorage("localStorage", visitorKey, fresh);
  return fresh;
};

/** What every report says about the page. */
export const pageDetails = (): Fields => ({
  device_type: isMobile() ? "MOBILE" : "DESKTOP",
  hostname: location.hostname,
  href: location.href,
  page_url: location.origin + location.pathname,
  uid: visitorId(),
});
