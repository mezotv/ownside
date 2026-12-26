import { writeStorage } from "@ownside/core/storage";

import { clearShelf } from "../recommendations/shelf.js";

/** What the Customer Hub keeps about the visitor. Some names end with an account or site. */
const kept = {
  local: [
    "__kl_sms_req_",
    "active_ticket_expired",
    "active_ticket_id",
    "atlas_browser_tool_calls_done",
    "atlas_token",
    "customer_hub_experiment_",
    "customer_hub_identified_on_site_last_activity_",
    "onsite_client_id",
    "pending_chat_message",
  ],
  session: [
    "customer_hub_experience_assignment",
    "customer_hub_identified_wishlist",
    "kl-atlas-sfcc-applied-coupons",
    "kl-hub-viewed-events",
  ],
};

const names = (area: "localStorage" | "sessionStorage") => {
  try {
    return Object.keys(globalThis[area]);
  } catch {
    // The browser blocks storage.
    return [];
  }
};

/**
 * Delete the login, the conversation, the favorites and the other traces of a visitor who
 * refused.
 */
export const forgetHubVisitor = () => {
  for (const [area, starts] of [
    ["localStorage", kept.local],
    ["sessionStorage", kept.session],
  ] as const) {
    for (const name of names(area)) {
      if (starts.some((start) => name.startsWith(start))) {
        writeStorage(area, name, null);
      }
    }
  }
  void clearShelf();
};
