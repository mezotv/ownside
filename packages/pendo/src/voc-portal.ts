import { later } from "@ownside/core/client";
import type { Fields } from "@ownside/core/values";
import {
  fieldsOf,
  isNumber,
  isText,
  parseFields,
  textOf,
} from "@ownside/core/values";

import type { Context } from "./context.js";
import { growRows } from "./guide-rows.js";
import { addNamedRules } from "./guide-styles.js";
import { leadingInteger } from "./lengths.js";
import { second } from "./numbers.js";
import { createTrustedOrigins } from "./trusted-origins.js";

const name = "VocPortal";
const holderId = "pendo-resource-center-container";
const loaderId = "pendo-voc-portal-loader";
const stylesId = "pendo-voc-portal-styles";
const sizedClass = "pendo-voc-portal-sized";
const boxSelector = "._pendo-step-container-size";
const portalSelector = 'iframe[src*="portal"][src*="mode=rc"]';
const homeSelector = "._pendo-resource-center-home-list";
const longestLoad = 10 * second;
const units = new Set(["%", "px", "vh", "vw"]);
const edge = 10;
const loaderRules = `#${loaderId}{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;background:#fff;z-index:2147483646}#${loaderId}::after{content:"";width:60px;height:60px;border:5px solid rgba(0,0,0,.12);border-top-color:#000;border-radius:50%;animation:pendo-voc-portal-spin 1s linear infinite}@keyframes pendo-voc-portal-spin{to{transform:rotate(360deg)}}`;

const holderOf = () => document.querySelector<HTMLElement>(`#${holderId}`);
const portalIn = (holder: HTMLElement | null) =>
  holder?.querySelector<HTMLIFrameElement>(portalSelector) ?? undefined;
/** The size that the address of a portal asks for. */
const askedSize = (source: string) => {
  const query = URL.parse(source, location.href)?.searchParams;
  const read = (side: "height" | "width", usual: string, usualUnit: string) => {
    const size = leadingInteger(query?.get(side) ?? "");
    const unit = query?.get(`${side}Unit`) || usualUnit;
    return size > 0 && units.has(unit) ? `${size}${unit}` : usual;
  };
  return {
    height: `${read("height", "85vh", "vh")} !important`,
    width: `${read("width", "90vw", "vw")} !important`,
  };
};
/** A size in a message of the portal. */
const sizeIn = (data: Fields, side: "height" | "width") => {
  const { isImportant, unit, value } = fieldsOf(data[side]);
  return isNumber(value) && isText(unit) && units.has(unit)
    ? `${value}${unit}${isImportant ? " !important" : ""}`
    : undefined;
};

interface VocPortalOptions {
  /** The ID of the guide that shows now. */
  activeGuide: () => string | undefined;
  /** The ID of the module that shows in the resource center. */
  activeModule: () => string | undefined;
  context: Context;
}
const fit = (holder: HTMLElement) => {
  growRows(holder);
  const { left } = holder.getBoundingClientRect();
  holder.style.transform = left < edge ? `translateX(${edge - left}px)` : "";
};
/** The portal for feedback in a resource center: its size and the messages that it sends. */
export const watchVocPortal = ({
  activeGuide,
  activeModule,
  context: { address, apiKey, config, metadata, signal },
}: VocPortalOptions) => {
  const origins = createTrustedOrigins(config);
  const ports = new Map<string, MessagePort>();
  let sized: Element[] = [];
  let known: { element: HTMLIFrameElement; source: string } | undefined;
  let removeRules: (() => void) | undefined;
  let rules = "";
  let stopWaiting: (() => void) | undefined;
  const removeLoader = () => {
    stopWaiting?.();
    stopWaiting = undefined;
    document.querySelector(`#${loaderId}`)?.remove();
  };
  const setSize = (width: string, height: string) => {
    const body = `{width:${width};height:${height}}`;
    const next = `#${holderId}.${sizedClass}${body}#${holderId} ${boxSelector}.${sizedClass}${body}`;
    if (next !== rules) {
      removeRules?.();
      rules = next;
      removeRules = addNamedRules(stylesId, next, config);
    }
  };
  const reset = () => {
    known = undefined;
    rules = "";
    removeRules?.();
    removeRules = undefined;
    for (const element of sized) {
      element.classList.remove(sizedClass);
    }
    sized = [];
    const holder = holderOf();
    if (holder) {
      holder.style.transform = "";
    }
    removeLoader();
  };
  const addLoader = (holder: HTMLElement, portal: HTMLIFrameElement) => {
    if (document.querySelector(`#${loaderId}`)) {
      return;
    }
    const removeOwn = addNamedRules(
      "pendo-voc-portal-loader-styles",
      loaderRules,
      config
    );
    signal.addEventListener("abort", removeOwn, { once: true });
    const loader = document.createElement("div");
    loader.id = loaderId;
    loader.role = "status";
    loader.ariaLabel = "Loading";
    const title = document.querySelector<HTMLElement>(
      "#pendo-resource-center-module-title-container"
    );
    if (title?.offsetHeight) {
      loader.style.top = `${title.offsetHeight}px`;
    }
    holder.append(loader);
    portal.addEventListener("load", removeLoader, { once: true, signal });
    stopWaiting = later(signal, longestLoad, removeLoader);
  };
  const open = (holder: HTMLElement, portal: HTMLIFrameElement) => {
    const source = portal.getAttribute("src") ?? "";
    known = { element: portal, source };
    const { height, width } = askedSize(source);
    setSize(width, height);
    for (const element of [holder, portal.closest(boxSelector)]) {
      if (element) {
        element.classList.add(sizedClass);
        sized.push(element);
      }
    }
    addLoader(holder, portal);
    fit(holder);
  };
  const look = () => {
    const holder = holderOf();
    const portal = portalIn(holder);
    if (
      holder &&
      portal &&
      (known?.element !== portal || known.source !== portal.getAttribute("src"))
    ) {
      open(holder, portal);
    } else if (
      known &&
      !portal &&
      (!holder || holder.querySelector(homeSelector))
    ) {
      reset();
    }
  };
  const observer = new MutationObserver(look);
  observer.observe(document.documentElement, {
    attributeFilter: ["src"],
    childList: true,
    subtree: true,
  });
  look();

  const describe = () => {
    const { account, parentAccount, visitor } = metadata.current();
    const whole = address.current();
    const query = URL.parse(whole)?.searchParams;
    return {
      account,
      apiKey,
      feedbackForm: query?.get("feedbackForm") || null,
      guideId: activeGuide(),
      parentAccount,
      portalCardUrl: query?.get("portalCard") || null,
      rcModuleId: activeModule(),
      sandboxMode: false,
      url: address.externalize(),
      urlWithQueryParams: whole,
      visitor,
    };
  };
  const resize = (data: Fields) => {
    const width = sizeIn(data, "width");
    const height = sizeIn(data, "height");
    const holder = holderOf();
    if (width && height) {
      setSize(width, height);
      removeLoader();
      if (holder) {
        fit(holder);
      }
    }
  };
  const answer = (
    message: Fields,
    data: string | undefined,
    event: MessageEvent
  ) => {
    const sender = String(message.sender);
    const reply = { ...message, data, isResponse: true };
    const port = ports.get(sender);
    if (port) {
      port.postMessage(reply);
      return;
    }
    const channel = new MessageChannel();
    // oxlint-disable-next-line no-use-before-define -- These functions call each other after setup.
    listen(channel.port1, sender);
    event.source?.postMessage(reply, {
      targetOrigin: event.origin,
      transfer: [channel.port2],
    });
  };
  const receive = (message: Fields, event: MessageEvent) => {
    if (message.isResponse) {
      return;
    }
    const data = textOf(message.data);
    switch (message.name) {
      case "message::ping": {
        answer(message, data, event);
        break;
      }
      case "pendo-voc::query": {
        answer(message, JSON.stringify(describe()), event);
        break;
      }
      case "pendo-voc::resize": {
        resize(parseFields(data ?? "") ?? {});
        break;
      }
      default:
    }
  };
  const listen = (port: MessagePort, sender: string) => {
    ports.set(sender, port);
    port.addEventListener(
      "message",
      (event) => {
        // SAFETY: Each field of a message is checked before use.
        receive(fieldsOf(event.data as Fields), event);
      },
      { signal }
    );
    port.start();
  };
  addEventListener(
    "message",
    (event) => {
      // SAFETY: Any page can send anything here, and every field is checked before use.
      const message = fieldsOf(event.data as Fields);
      const sender = textOf(message.sender);
      if (!sender?.includes(name) || !origins.trusts(event.origin)) {
        return;
      }
      const [port] = event.ports;
      if (port && !ports.has(sender)) {
        listen(port, sender);
      }
      receive(message, event);
    },
    { signal }
  );
  addEventListener(
    "resize",
    () => {
      const holder = holderOf();
      if (holder) {
        growRows(holder);
      }
    },
    { signal }
  );
  signal.addEventListener(
    "abort",
    () => {
      observer.disconnect();
      reset();
      for (const port of ports.values()) {
        port.close();
      }
      ports.clear();
    },
    { once: true }
  );
};
