import { fieldsOf } from "@ownside/core/values";

import type { Context } from "../context.js";
import type { Events } from "../events.js";
import type { Visitor } from "../visitor.js";
import type { IntegrationContext } from "./context.js";
import { linkGoogleAnalytics } from "./google-analytics.js";
import { linkHubSpot } from "./hubspot.js";
import type { HubSpotOptions } from "./hubspot.js";
import { linkOptimizely } from "./optimizely.js";
import { linkShopify } from "./shopify.js";

export interface IntegrationOptions {
  /**
   * HubSpot forms whose answers Lucky Orange may receive, by form ID, or true for all of
   * them. The answers contain personal data, so nothing is captured without this list.
   */
  hubspotForms?: readonly string[] | true | undefined;
  /**
   * Other origins whose frames may report HubSpot forms, such as the one of a call to
   * action. Messages of the page itself and of frames of its origin always count.
   */
  hubspotOrigins?: readonly string[] | undefined;
}

/** Connect the other services that the account has turned on. */
export const linkIntegrations = (
  context: Context,
  { events, visitor }: { events: Events; visitor: Visitor },
  hubspot: HubSpotOptions
) => {
  const links = new Map<string, (link: IntegrationContext) => void>([
    ["google-analytics", linkGoogleAnalytics],
    ["hubspot", (link) => linkHubSpot(link, hubspot)],
    ["optimizely", linkOptimizely],
    ["shopify", linkShopify],
  ]);
  for (const { integrationId, settings: about } of context.settings.list(
    "integrations"
  )) {
    try {
      links.get(String(integrationId))?.({
        ...context,
        about: fieldsOf(about),
        events,
        visitor,
      });
    } catch {
      // A service that fails must not stop the others.
    }
  }
};
