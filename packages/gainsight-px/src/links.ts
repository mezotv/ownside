import type { Fields } from "@ownside/core/values";

import { contentOf, proxied } from "./content-markup.js";
import type { EngagementReporter } from "./engagement-reporter.js";
import type { Engagement, StepPlace } from "./engagement.js";
import { publicFacts } from "./engagement.js";
import type { Hub } from "./hub.js";
import { canVisit } from "./navigation.js";
import type { Settings } from "./settings.js";
import { decoded } from "./text.js";
import { resolveAddress } from "./url-placeholders.js";

/** Read the HTML of an engagement and lead its links through PX. */
export const trackedContent = (
  html: string,
  engagement: Engagement,
  reporter: EngagementReporter,
  settings: Settings,
  step?: StepPlace
) => {
  const content = contentOf(proxied(html, settings), settings);
  for (const link of content.querySelectorAll("a")) {
    const target = resolveAddress(
      window.location.href,
      decoded(link.getAttribute("href") ?? "")
    );
    if (!canVisit(target)) {
      // Decoding can bring out an address that the cleaning did not recognize.
      link.removeAttribute("href");
      continue;
    }
    link.href = reporter.desktop.isOn
      ? target
      : reporter.link(engagement, target, step);
  }
  return content;
};
/** Tell listeners of the page which link people followed. */
export const announceLinks = (
  root: ParentNode,
  engagement: Engagement,
  hub: Hub,
  signal: AbortSignal,
  step?: Fields
) => {
  for (const link of root.querySelectorAll<HTMLAnchorElement>("a[href]")) {
    link.addEventListener(
      "click",
      () => {
        const [, target] = link.href.split("ru=");
        if (target === undefined) {
          return;
        }
        const isButton =
          link.parentElement?.classList.contains("apt-custom-button") ?? false;
        const facts = publicFacts(
          engagement,
          isButton ? "Custom Button clicked" : "Link Clicked"
        );
        const address = decodeURIComponent(target);
        const [first, second] = isButton
          ? ["customButtonClick", "CUSTOM_BUTTON_CLICK"]
          : ["linkClick", "LINK_CLICK"];
        hub.emit(first, address, facts, step);
        hub.emit(second, address, facts, step);
      },
      { signal }
    );
  }
};
