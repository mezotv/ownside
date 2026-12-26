import { element } from "@ownside/widget/dom";
import { drawQr } from "@ownside/widget/qr";

import type { Channel } from "./config.js";
import type { ZendeskLabels } from "./labels.js";

export interface ChannelPageParts {
  labels: ZendeskLabels;
  /** Ask the service for the address that continues this conversation. */
  load: () => Promise<string>;
  onFollow: () => void;
}

/** Show a code for the visitor's phone and a link for this device. */
export const drawChannel = (channel: Channel, parts: ChannelPageParts) => {
  const { labels, load, onFollow } = parts;
  const content = element("div", { "aria-live": "polite", class: "channel" });
  const showProblem = () => {
    const retry = element("button", { type: "button" }, labels.retry);
    retry.addEventListener("click", () => {
      // oxlint-disable-next-line no-use-before-define -- These functions call each other after setup.
      void show();
    });
    content.replaceChildren(
      element("p", {}, labels.channelFailed),
      element("div", { class: "choices" }, retry)
    );
  };
  const show = async () => {
    content.replaceChildren(element("p", {}, labels.channelLoading));
    try {
      const address = await load();
      const link = element(
        "a",
        { href: address, rel: "noopener noreferrer", target: "_blank" },
        labels.channelOpen
      );
      link.addEventListener("click", onFollow);
      content.replaceChildren(
        element("p", {}, labels.channelScan),
        drawQr(address, labels.channelCode),
        element("div", { class: "choices" }, link)
      );
    } catch {
      showProblem();
    }
  };
  void show();
  return element(
    "div",
    {},
    element("h3", {}, labels.channels[channel.type]),
    content
  );
};
