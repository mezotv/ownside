import type { Fields } from "@ownside/core/values";

import type { Services } from "./services.js";
import { isMobile } from "./session.js";

type Reporter = Pick<Services, "layout" | "metrics">;

/** Report the form in which the messenger starts. */
export const reportLoaded = (
  { layout, metrics }: Reporter,
  extra: Fields = {}
) => {
  const { configured, name, selector } = layout;
  // oxlint-disable-next-line sort-keys -- The service receives the fields in this order.
  metrics.add(["loaded", "messenger_widget"], {
    ...extra,
    device_type: isMobile() ? "mobile" : "desktop",
    configured_messenger_layout: configured,
    ...(selector && { embed_messenger: selector }),
    page_url: metrics.safeUrl(),
    ...(name === "spotlight" && { fin_only: "true" }),
  });
};

/** Report whether the page has the element that should hold the messenger. */
export const reportContainer = ({ layout, metrics }: Reporter) => {
  const { selector = "" } = layout;
  const found = layout.container();
  if (found && document.querySelectorAll(selector).length > 1) {
    metrics.add([
      "degraded",
      "embedded_container",
      "messenger",
      "multiple_targets",
    ]);
  }
  metrics.add([
    found ? "attached" : "failed",
    "embedded_container",
    "messenger",
    found ? "success" : "target_not_found",
  ]);
};
