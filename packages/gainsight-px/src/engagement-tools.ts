import type { Fields } from "@ownside/core/values";
import { fieldsOf, textOf } from "@ownside/core/values";

import { opacityOf, withOpacity } from "./colors.js";
import type { EngagementReporter } from "./engagement-reporter.js";
import type { Engagement, EngagementHost } from "./engagement.js";
import type { GuideStore } from "./guide-store.js";
import type { Modal } from "./modal.js";
import type { Modals } from "./modals.js";
import { outerArea, scopeCss, styleElement } from "./scoped-css.js";
import type { Settings } from "./settings.js";

/** What every type of engagement works with. */
export interface EngagementTools {
  readonly host: EngagementHost;
  readonly modals: Modals;
  readonly reporter: EngagementReporter;
  readonly store: GuideStore;
  /** An engagement of a type is gone, so that another can show. */
  finish: (type: string) => void;
}
/** Something that shows one type of engagement. */
export interface Presenter {
  close: () => void;
  show: (engagement: Engagement) => void;
}

/** Add the style sheets of the account, limited to the engagement. */
export const addStyles = (
  parent: Element,
  { coreStyling, engagementCoreStyling, overrideStyling }: Fields,
  settings: Settings,
  areas: { own: string; shared: string },
  outer = outerArea
) => {
  const sheets = [
    { area: areas.shared, css: coreStyling },
    { area: areas.own, css: engagementCoreStyling },
    { area: areas.own, css: overrideStyling },
  ];
  for (const { area, css } of sheets) {
    const text = textOf(css);
    if (text?.trim()) {
      parent.append(styleElement(scopeCss(text, area, outer), settings));
    }
  }
};
/** Color what lies between the page and the engagement. */
export const paintOverlay = (
  { overlay, root }: Modal,
  { overlayColor, overlayFill }: Fields
) => {
  const fill = Number(overlayFill ?? 0);
  if (overlayColor) {
    overlay.style.background = withOpacity(overlayColor, fill / 100);
  }
  if (fill < 1) {
    root.classList.add("apt-popup-disable-overlay");
  }
  return Boolean(overlayColor) && fill > 0;
};
export const backgroundOf = (color: string, fill: Fields[string]) =>
  withOpacity(color, opacityOf(fill));
export const settingsOf = ({ content }: Engagement) =>
  fieldsOf(content.settings);
