import {
  consentGate,
  exposeGlobal,
  installOnce,
  later,
} from "@ownside/core/client";
import { installations as createRegistry } from "@ownside/core/lifecycle";
import type { Value } from "@ownside/core/values";

import { forgetStored } from "./cookies.js";
import type { TriggerOptions } from "./creatives.js";
import type {
  AttentiveEventData,
  AttentiveEventName,
} from "./manual-events.js";
import type { ProductEvent } from "./product-events.js";
import type { AttentiveSettings } from "./settings.js";
import { Tag } from "./tag.js";
import type { AttentiveOptions } from "./tag.js";

export type { ProductTracking } from "./commerce.js";
export type { AttentiveCreative } from "./creative-api.js";
export type { CreativeMessage } from "./creative-message.js";
export type {
  CreativeControls,
  CreativeOptions,
  RenderCreative,
} from "./creative-slot.js";
export type { TriggerOptions } from "./creatives.js";
export type { FieldName, FieldReader, FieldReaders } from "./fields.js";
export type {
  AttentiveEventData,
  AttentiveEventName,
  AttentiveProduct,
} from "./manual-events.js";
export type { ProductEvent, SourceOrder } from "./product-events.js";
export type { AttentiveSettings, AttentiveSiteRules } from "./settings.js";

export type { AttentiveOptions } from "./tag.js";
export interface JoinOptions {
  /** The checkout belongs to Recharge. */
  recharge?: boolean;
}

/** Work only with consent, and delete what is stored when the visitor refuses. */
const consentSwitch = (start: (signal: AbortSignal) => void) => {
  const gate = consentGate(start);
  return {
    consent(granted: boolean) {
      gate.consent(granted);
      if (!granted) {
        forgetStored();
      }
    },
    dispose: gate.dispose,
  };
};

/** Report shop events to Attentive and show its creatives. */
export const createAttentive = (options: AttentiveOptions) => {
  const tag = new Tag(options);
  const gate = consentSwitch((signal) => tag.start(signal));
  if (options.consent !== false) {
    gate.consent(true);
  }
  return {
    consent: gate.consent,
    dispose: gate.dispose,
    flush: () => tag.flush(),
    /** Close the marketing creative. */
    hide: () => tag.hide(),
    /** Subscribe a phone number that the visitor entered at checkout. */
    join: (phone: string, { recharge = false }: JoinOptions = {}) =>
      tag.join(phone, false, recharge),
    /** Count a page view and choose creatives again, after client-side navigation. */
    show: () => tag.show(),
    track: (name: AttentiveEventName, data: AttentiveEventData = {}) =>
      tag.track(name, data),
    /** Subscribe a phone number to messages about the order only. */
    transactionalJoin: (
      phone: string,
      { recharge = false }: JoinOptions = {}
    ) => tag.join(phone, true, recharge),
    /** Show a creative now, without the display rules of this page. */
    trigger: (request?: TriggerOptions) => tag.trigger(request),
    visitorId: () => tag.visitorId(),
  };
};

export interface AttentivePage {
  fireEvent: (name: string, data?: Value) => void;
  hide: () => void;
  invoked: boolean;
  metaTrackingStarted?: boolean;
  show: () => void;
  trigger: (
    filter?: string,
    anonymousId?: string,
    email?: string,
    creativeId?: number | string,
    hidden?: boolean
  ) => void;
}
type Host = Window & {
  __attentive?: Partial<AttentivePage>;
  __attentive_bca_events?: ProductEvent[];
  __attentive_cfg?: AttentiveSettings;
  __attentive_domain?: string;
  __attn_loaded_via_cloudflare?: boolean;
  __attn_mo?: boolean;
  __attnLoaded?: boolean;
};

const installPage = (host: Host, options: AttentiveOptions) => {
  const settings = Object.freeze({
    ...host.__attentive_cfg,
    ...options.settings,
  });
  const tag = new Tag({ ...options, settings });
  let active: AbortSignal | undefined;
  let waiting = false;
  const page: AttentivePage = {
    ...host.__attentive,
    fireEvent(name, data) {
      if (settings.mef !== "ACTIVE" || waiting || !active || active.aborted) {
        return;
      }
      // Calls that follow within half a second are repeats of the first one.
      waiting = true;
      later(active, 500, () => {
        waiting = false;
        // Attentive drops a call without data.
        if (data !== undefined) {
          tag.track(name, data);
        }
      });
    },
    hide: () => tag.hide(),
    invoked: true,
    metaTrackingStarted: true,
    show: () => tag.show(),
    trigger: (filter, anonymousId, email, creativeId, hidden) =>
      tag.trigger({
        ...(filter && { filter }),
        ...(anonymousId && { anonymousId }),
        ...(email && { email }),
        ...(creativeId && { creativeId }),
        ...(hidden && { hidden }),
      }),
  };
  const restore = [
    exposeGlobal(host, "__attn_loaded_via_cloudflare", true),
    exposeGlobal(host, "__attentive_domain", tag.domain),
    exposeGlobal(host, "__attentive_cfg", settings),
    exposeGlobal(host, "__attentive_bca_events", tag.queue),
    exposeGlobal(host, "__attn_mo", true),
    exposeGlobal(host, "__attnLoaded", true),
    exposeGlobal(host, "__attentive", page),
  ];
  const gate = consentSwitch((signal) => {
    active = signal;
    waiting = false;
    tag.start(signal);
  });
  if (options.consent !== false) {
    gate.consent(true);
  }
  return {
    consent: gate.consent,
    dispose() {
      gate.dispose();
      for (const undo of restore) {
        undo();
      }
    },
    flush: () => tag.flush(),
  };
};

const installations = createRegistry<Window, ReturnType<typeof installPage>>();
/** Provide the page API of Attentive's `dtag.js`. */
export const installAttentive = (options: AttentiveOptions) =>
  installOnce(installations, window, () => installPage(window, options));
