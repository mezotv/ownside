import { quietly } from "@ownside/core/async";
import { later } from "@ownside/core/client";
import {
  fieldsOf,
  isFields,
  isNumber,
  isPresent,
  isText,
  listOf,
  numberOf,
  textOf,
} from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import type { GivenConsent } from "./types.js";

const answerTime = 100;
const purposes = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
const features = [1, 2];
const liveIntentVendor = 148;
const europeanSection = 2;
const gppVersion = "1.1";

export interface Consent {
  forced: boolean;
  gdpr?: { applies?: boolean; permits: boolean; text?: string } | undefined;
  gpp?: { sections: number[]; text: string } | undefined;
  usp?: string | undefined;
}

/** Whether requests and storage are allowed. */
export const allows = ({ forced, gdpr }: Consent) =>
  !forced && (!gdpr?.applies || (Boolean(gdpr.text) && gdpr.permits));
/** Whether the visitor's identifiers must be deleted and no page event may be automatic. */
export const isPrivate = ({ forced, gdpr, gpp }: Consent) =>
  forced ||
  (Boolean(gdpr?.applies || gpp?.sections.includes(europeanSection)) &&
    !(gdpr?.text && gdpr.permits));

/** Consent that a tag received with its settings instead of from the page. */
export const consentFrom = (given: GivenConsent): Consent => ({
  forced: given.forcedPrivacyMode ?? false,
  gdpr: given.gdpr && {
    ...(given.gdpr.gdprApplies !== undefined && {
      applies: given.gdpr.gdprApplies,
    }),
    // Purposes are unknown, so a string for a visitor under GDPR never permits.
    permits: false,
    text: given.gdpr.consentString,
  },
  gpp: given.gpp && {
    sections: given.gpp.applicableSections,
    text: given.gpp.consentString,
  },
  usp: given.usPrivacy?.consentString,
});

type Reply = (data: Fields | null, success: boolean) => void;
interface PlatformHost extends Window {
  __gpp?: (
    command: string,
    reply: Reply,
    parameter?: number,
    version?: string
  ) => Fields | undefined;
  __tcfapi?: (
    command: string,
    version: number,
    reply: Reply,
    parameter?: number
  ) => void;
  __uspapi?: (command: string, version: number, reply: Reply) => void;
}

/** Find the consent platform of a page that embeds this one. */
const locate = (name: string) => {
  let current: Window = window;
  for (let depth = 0; depth < 50; depth += 1) {
    try {
      if (name in current.frames) {
        return current;
      }
    } catch {
      // A page on another origin hides its frames unless it has one of this name.
    }
    if (current === window.top) {
      return;
    }
    current = current.parent;
  }
};

interface FrameCall {
  command: Fields;
  frame: Window;
  id: string;
  name: string;
  reply: Reply;
}
/** Exchange IAB messages with a consent platform in another frame. */
const callFrame = (
  signal: AbortSignal,
  { command, frame, id, name, reply }: FrameCall
) => {
  window.addEventListener(
    "message",
    ({ data, source }: MessageEvent<Value>) => {
      const answer = fieldsOf(fieldsOf(data)[`${name}Return`]);
      if (source === frame && answer.callId === id) {
        reply(fieldsOf(answer.returnValue), answer.success === true);
      }
    },
    { signal }
  );
  frame.postMessage({ [`${name}Call`]: { ...command, callId: id } }, "*");
};
const ignore = () => {
  // Nothing depends on the removal of a listener.
};

type Changed = () => void;
/** Read TCF, GPP and US Privacy signals and follow later changes. */
export class ConsentManager {
  private current: Consent | undefined;
  private readonly changed: (consent: Consent) => void;
  private gdpr: Consent["gdpr"];
  private gpp: Consent["gpp"];
  private loading: Promise<Consent> | undefined;
  private readonly signal: AbortSignal;
  private usp: string | undefined;

  constructor(signal: AbortSignal, changed: (consent: Consent) => void) {
    this.signal = signal;
    this.changed = changed;
  }
  /** Each source has 100 ms to answer. Missing sources do not restrict anything. */
  load() {
    this.loading ??= this.read();
    return this.loading;
  }
  private async read() {
    const limited = async (listen: (answered: Changed) => boolean) => {
      const { promise, resolve } = Promise.withResolvers<null>();
      const done = () => resolve(null);
      if (listen(done)) {
        const cancel = later(this.signal, answerTime, done);
        this.signal.addEventListener("abort", done, { once: true });
        await quietly(promise);
        cancel();
      }
    };
    await Promise.all([
      limited((answered) => this.listenTcf(answered)),
      limited((answered) => this.listenGpp(answered)),
      limited((answered) => this.readUsp(answered)),
    ]);
    this.current = this.combine();
    return this.current;
  }
  private combine(): Consent {
    return { forced: false, gdpr: this.gdpr, gpp: this.gpp, usp: this.usp };
  }
  private update() {
    const next = this.combine();
    if (
      this.current &&
      !this.signal.aborted &&
      JSON.stringify(next) !== JSON.stringify(this.current)
    ) {
      this.current = next;
      this.changed(next);
    }
  }
  private listenTcf(answered: Changed) {
    const host: PlatformHost = window;
    const { signal } = this;
    let listener: number | undefined;
    const accept: Reply = (data, success) => {
      const notice = fieldsOf(data);
      const { eventStatus, gdprApplies: applies, tcString } = notice;
      listener = numberOf(notice.listenerId) ?? listener;
      const settled =
        applies === false ||
        eventStatus === "tcloaded" ||
        eventStatus === "useractioncomplete";
      if (!success || !settled || signal.aborted) {
        return;
      }
      const granted = fieldsOf(fieldsOf(notice.purpose).consents);
      const optins = fieldsOf(notice.specialFeatureOptins);
      const vendors = fieldsOf(fieldsOf(notice.vendor).consents);
      const text = textOf(tcString);
      this.gdpr = {
        ...(isPresent(applies) && { applies: Boolean(applies) }),
        permits:
          purposes.every((id) => granted[id] === true) &&
          features.every((id) => optins[id] === true) &&
          vendors[liveIntentVendor] === true,
        ...(text !== undefined && { text }),
      };
      this.update();
      answered();
    };
    const api = host.__tcfapi;
    if (api) {
      api("addEventListener", 2, accept);
      signal.addEventListener("abort", () =>
        api("removeEventListener", 2, ignore, listener)
      );
      return true;
    }
    return this.askFrame("__tcfapi", accept, () => listener, 2);
  }
  private listenGpp(answered: Changed) {
    const host: PlatformHost = window;
    const { signal } = this;
    let listener: number | undefined;
    const accept: Reply = (data) => {
      const notice = fieldsOf(data);
      listener = numberOf(notice.listenerId) ?? listener;
      const { pingData: ping } = notice;
      const version = fieldsOf(ping).gppVersion;
      const supported =
        !version || [gppVersion, "1.0"].includes(String(version));
      if (
        isFields(ping) &&
        supported &&
        ping.signalStatus === "ready" &&
        !signal.aborted
      ) {
        this.gpp = {
          sections: listOf(ping.applicableSections).filter(isNumber),
          text: textOf(ping.gppString) ?? "",
        };
        this.update();
        answered();
      }
    };
    const api = host.__gpp;
    if (api) {
      accept(
        api("addEventListener", accept, undefined, gppVersion) ?? null,
        true
      );
      signal.addEventListener("abort", () =>
        api("removeEventListener", ignore, listener, gppVersion)
      );
      return true;
    }
    return this.askFrame("__gpp", accept, () => listener, gppVersion);
  }
  private askFrame(
    name: "__gpp" | "__tcfapi",
    reply: Reply,
    listener: () => number | undefined,
    version: number | string
  ) {
    const frame = locate(`${name}Locator`);
    if (!frame) {
      return false;
    }
    const id = `li_${name === "__gpp" ? "gpp" : "tcf"}_call_${Math.random()}`;
    const command = { command: "addEventListener", version };
    callFrame(this.signal, { command, frame, id, name, reply });
    this.signal.addEventListener("abort", () =>
      frame.postMessage(
        {
          [`${name}Call`]: {
            callId: id,
            command: "removeEventListener",
            parameter: listener(),
            version,
          },
        },
        "*"
      )
    );
    return true;
  }
  private readUsp(answered: Changed) {
    const host: PlatformHost = window;
    const accept: Reply = (data, success) => {
      const text = fieldsOf(data).uspString;
      if (success && isText(text)) {
        this.usp = text;
      }
      answered();
    };
    if (host.__uspapi) {
      host.__uspapi("getUSPData", 1, accept);
      return true;
    }
    const frame = locate("__uspapiLocator");
    if (frame) {
      callFrame(this.signal, {
        command: { command: "getUSPData", version: 1 },
        frame,
        id: `li_uspapi_call_${Math.random()}`,
        name: "__uspapi",
        reply: accept,
      });
    }
    return frame !== undefined;
  }
}
