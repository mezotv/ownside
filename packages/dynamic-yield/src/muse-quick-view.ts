import { every, later } from "@ownside/core/client";
import { fieldsOf } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";
import { element } from "@ownside/widget/dom";

import { productText } from "./muse-products.js";
import type { MuseSettings } from "./muse-settings.js";
import { onPress } from "./muse-view.js";
import type { MuseView } from "./muse-view.js";
import { readReply } from "./replies.js";
import { createStyle } from "./styles.js";

const closeDelay = 100;
const searchDelay = 200;
const frameRights =
  "allow-same-origin allow-scripts allow-forms allow-popups allow-modals";
const belowQuickView = "999999";
const aboveAll = "1000000000000000";

type ShopCommand = (
  name: "sub",
  value: {
    callback: (event: Value, name: Value, properties: Value) => void;
    on: string;
  }
) => void;
interface ShopWindow extends Window {
  DY?: { API?: ShopCommand };
}

const isOwnAddress = (address: string) =>
  URL.parse(address, location.href)?.origin === location.origin;
/** Code of another site must not run as this one. */
export const isOwnPage = (item: Fields) =>
  isOwnAddress(productText(item, "url"));

interface QuickViewOptions {
  /** A product went into the cart. */
  added: (item: Fields) => void;
  closed: () => void;
  fail: (error: string) => void;
  nonce?: string | undefined;
  signal: AbortSignal;
}
/** A product page inside the chat. */
export const createQuickView = (
  { panel, quickBack, quickClose, quickOverlay, quickView }: MuseView,
  { hidden, quickViewDelay }: MuseSettings,
  { added, closed, fail, nonce, signal }: QuickViewOptions
) => {
  let current: { end: AbortController; frame: HTMLElement } | undefined;

  const close = () => {
    const closing = current;
    if (!closing) {
      return;
    }
    current = undefined;
    closing.end.abort();
    later(signal, closeDelay, () => {
      closing.frame.remove();
      for (const loader of quickView.querySelectorAll(".main-loader")) {
        loader.remove();
      }
      quickOverlay.classList.add("dy-muse-hidden");
      panel.style.zIndex = aboveAll;
      closed();
    });
  };
  quickOverlay.addEventListener("click", close);
  onPress(quickClose, close);
  onPress(quickBack, close);

  /** Follow the shop's own Dynamic Yield tag inside the frame. */
  const watchCart = (
    frame: HTMLIFrameElement,
    item: Fields,
    end: AbortSignal
  ) => {
    let isFollowed = false;
    every(end, searchDelay, () => {
      if (isFollowed) {
        return;
      }
      // SAFETY: The page in the frame is one of the shop's own.
      const shop = frame.contentWindow as ShopWindow | null;
      const command = shop?.DY?.API;
      if (command) {
        isFollowed = true;
        command("sub", {
          callback: (_event, _name, properties) => {
            if (
              !end.aborted &&
              fieldsOf(properties).dyType === "add-to-cart-v1"
            ) {
              close();
              added(item);
            }
          },
          on: "dy-event",
        });
      }
    });
  };
  const write = (frame: HTMLIFrameElement, page: string) => {
    const target = frame.contentDocument;
    if (!target) {
      return;
    }
    // The page keeps the address of this one, which `srcdoc` would change.
    target.open();
    target.write(page);
    if (hidden) {
      const style = createStyle(`${hidden}{display:none!important}`, nonce);
      style.id = "dy-muse-css";
      target.head.append(target.adoptNode(style));
    }
    target.close();
  };

  return {
    async open(item: Fields) {
      const address = productText(item, "url");
      const end = new AbortController();
      const frame = element("iframe", {
        height: "100%",
        id: "quick-view-iframe",
        sandbox: frameRights,
        title: productText(item, "name"),
        width: "100%",
      });
      const loader = element("span", { class: "main-loader" });
      current = { end, frame };
      quickView.append(frame, loader);
      quickOverlay.classList.remove("dy-muse-hidden");
      panel.style.zIndex = belowQuickView;
      const ends = AbortSignal.any([signal, end.signal]);
      try {
        const response = await fetch(address, { signal: ends });
        // The address of a product can lead to another site.
        if (!response.ok || !isOwnAddress(response.url)) {
          throw new Error(`No page of this site at ${address}`);
        }
        const page = await readReply(response, ends);
        if (!ends.aborted) {
          write(frame, page);
          later(ends, quickViewDelay, () => {
            loader.remove();
            frame.style.opacity = "1";
          });
          watchCart(frame, item, ends);
        }
      } catch (error) {
        if (!ends.aborted) {
          close();
          fail(String(error));
        }
      }
    },
  };
};
export type QuickView = ReturnType<typeof createQuickView>;
