import { isText, parseFields } from "@ownside/core/values";

import { cookieValue } from "./providers.js";

/** The ID of a visitor who came from a Klaviyo message. Wisepops targets by it. */
export const klaviyoId = () => {
  const cookie = cookieValue("__kla_id");
  if (!cookie) {
    return;
  }
  try {
    const exchange = parseFields(atob(cookie))?.$exchange_id;
    return isText(exchange) && exchange ? exchange : undefined;
  } catch {
    // Another script owns this cookie, so it can hold anything.
  }
};
