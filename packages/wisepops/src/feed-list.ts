import { element } from "@ownside/widget/dom";

import type { FeedActions } from "./feed-actions.js";
import type { FeedNotification } from "./feed-model.js";
import { drawing, symbolButton } from "./feed-parts.js";
import { teaserFor } from "./feed-teaser.js";
import { isShopify } from "./shopify.js";
import type { FeedSettings } from "./site.js";

export const defaultTitle = "Updates";
const branding = () =>
  element(
    "a",
    {
      class: "list-view__branding",
      href: `https://wisepops.com/notifications?utm_source=Widget&utm_medium=Link&utm_campaign=${location.host}`,
      rel: "noopener noreferrer",
      target: "_blank",
    },
    drawing("bell"),
    element(
      "span",
      { class: "list-view__branding-text" },
      "Notifications by Wisepops"
    )
  );
const showsBranding = ({ wisp_icon: wanted }: FeedSettings) =>
  !isShopify() && (wanted ?? true);

interface ListState {
  /** False until the service has answered for the first time. */
  loaded: boolean;
  mobile: boolean;
  notifications: FeedNotification[];
}
/** Draw the list of notifications. */
export const createListView = (
  { loaded, mobile, notifications }: ListState,
  actions: FeedActions
) => {
  const { settings } = actions;
  const header = element(
    "div",
    { class: "list-view__header" },
    element(
      "h3",
      { class: "list-view__title" },
      settings.feed_title || defaultTitle
    ),
    symbolButton(
      "cross",
      {
        className: "close-button list-view__close",
        label: "Close notifications",
      },
      () => actions.close()
    )
  );
  const footer = showsBranding(settings) ? branding() : null;
  const view = element("div", { class: "list-view hide-scrollbar" });
  if (mobile) {
    view.addEventListener(
      "scroll",
      () =>
        header.classList.toggle(
          "list-view__header--scrolled",
          view.scrollTop > 0
        ),
      { passive: true }
    );
  }
  if (!notifications.length) {
    if (!loaded) {
      view.setAttribute("aria-busy", "true");
    }
    view.append(
      ...(mobile ? [header] : []),
      element(
        "div",
        { class: "empty-state" },
        drawing("bell", "empty-state__icon"),
        loaded
          ? element("p", { class: "visually-hidden" }, "No notifications yet")
          : null
      ),
      ...(footer ? [footer] : [])
    );
    return view;
  }
  view.append(
    element(
      "div",
      { class: "list-view__content" },
      mobile ? header : null,
      element(
        "ul",
        {
          "aria-label": "Notifications",
          class: "list-view__teasers",
          role: "list",
        },
        ...notifications.map((notification, index) =>
          element(
            "li",
            { "data-index": index },
            teaserFor(notification, index, actions)
          )
        )
      ),
      footer
    )
  );
  return view;
};
