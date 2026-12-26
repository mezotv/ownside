import { isCallable } from "@ownside/core/callable";
import type { Fields } from "@ownside/core/values";
import type { Scope } from "@ownside/widget/scope";

import type { Logger } from "./logger.js";
import type { CampaignId } from "./session.js";

export const callbackNames = [
  "after-initialization",
  "before-tab-display",
  "before-popup-display",
  "before-form-submit",
  "after-form-submit",
  "before-tracked-click",
  "after-tracked-click",
  "after-popup-close",
  "experiment-exposure",
] as const;
export type CallbackName = (typeof callbackNames)[number];
const isName = (value: string): value is CallbackName =>
  callbackNames.some((name) => name === value);

/** The campaign that a callback is about. */
export interface CampaignHandle {
  campaignId?: CampaignId;
  close?: () => void;
  getElement?: () => HTMLElement | null | undefined;
  id: CampaignId;
  trackClick?: () => void;
  wisebrainId?: string;
}
export interface CallbackDetail {
  campaign?: { id: CampaignId; name: string };
  isControl?: boolean;
  is_control_group?: boolean;
  location?: Fields;
  popup?: CampaignHandle;
  properties?: Fields;
  target?: EventTarget;
  variant?: { id: number; label: string };
  wisepops?: object;
}
export type CallbackEvent = CustomEvent<CallbackDetail>;
export type CallbackListener = (event: CallbackEvent) => void;

const prefix = "wisepops.";
/** Show the element that the campaign named instead of the dispatch target. */
const withTarget = (event: CallbackEvent) =>
  new Proxy(event, {
    get(source, key) {
      if (key === "target") {
        return source.detail?.target ?? source.target;
      }
      // SAFETY: The proxy only passes on members that the event itself has.
      const value = source[key as keyof CallbackEvent];
      // Native event methods only accept the event itself as `this`.
      return isCallable(value) ? value.bind(source) : value;
    },
  });

export interface ListenOptions extends AddEventListenerOptions {
  passive?: boolean;
}

/** The JavaScript callbacks that a page or a campaign registers. */
export const createCallbacks = (
  scope: Scope,
  logger: Logger,
  api: () => object
) => {
  let started: CallbackEvent | undefined;
  const attach = (
    name: CallbackName,
    listener: CallbackListener,
    id?: CampaignId,
    options?: ListenOptions
  ) => {
    const run = (event: CallbackEvent) => {
      const campaign = event.detail?.popup?.id;
      if (!id || !campaign || String(campaign) === String(id)) {
        listener(event);
      }
    };
    if (name === "after-initialization" && started) {
      run(started);
      return;
    }
    const handle = (event: Event) => {
      // SAFETY: Only campaigns dispatch events under this prefix.
      run(withTarget(event as CallbackEvent));
    };
    document.addEventListener(prefix + name, handle, options);
    scope.add(() =>
      document.removeEventListener(prefix + name, handle, options)
    );
  };
  return {
    attach,
    /** Tell listeners about a campaign. Returns the event with its outcome. */
    dispatch(
      name: CallbackName,
      detail: CallbackDetail,
      { cancelable = false, target = document.body } = {}
    ): CallbackEvent {
      const event = new CustomEvent<CallbackDetail>(prefix + name, {
        bubbles: true,
        cancelable,
        composed: true,
        detail: { target, wisepops: api(), ...detail },
      });
      target.dispatchEvent(event);
      return event;
    },
    /** Register a callback the way the public `listen` command does. */
    listen(
      requested: string,
      idOrListener?: CallbackListener | CampaignId,
      optionalListener?: CallbackListener,
      options?: ListenOptions
    ) {
      const name = requested.startsWith(prefix)
        ? requested.slice(prefix.length)
        : requested;
      if (!isName(name)) {
        logger.log(
          "error",
          `Event ${requested} is not a valid WisePops event. Valid events are: ${callbackNames.join(", ")}`
        );
        return;
      }
      const direct = isCallable(idOrListener);
      const listener = direct ? idOrListener : optionalListener;
      const id = direct ? Number.NaN : Math.trunc(Number(idOrListener));
      if (!listener) {
        logger.log("error", 'Method "listen" requires a listener');
        return;
      }
      if (!isCallable(listener)) {
        logger.log("error", 'Method "listen" requires a function as listener');
        return;
      }
      if (name === "after-initialization" && id) {
        logger.log("warn", `The ID ${id} is ignored for ${name}`);
      }
      attach(name, listener, id || undefined, options);
    },
    start(properties: Fields) {
      started = new CustomEvent<CallbackDetail>(
        `${prefix}after-initialization`,
        { detail: { properties, wisepops: api() } }
      );
      document.dispatchEvent(started);
    },
  };
};
export type Callbacks = ReturnType<typeof createCallbacks>;
