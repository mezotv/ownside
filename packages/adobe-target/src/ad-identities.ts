import { later } from "@ownside/core/client";
import { hiddenFrame } from "@ownside/core/frames";
import { isText, parseFields, textOf } from "@ownside/core/values";

import type { AdCookie, AdIdentity } from "./ad-cookie.js";
import { allowsThirdPartyCookies } from "./browser.js";
import type { Runtime } from "./runtime.js";

interface Id5Instance {
  getUserId: () => string | null | undefined;
  onAvailable: (done: (status: Id5Instance) => void, delay?: number) => void;
}
interface PartnerWindow extends Window {
  ID5?: { init: (options: { partnerId: number }) => Id5Instance };
  ats?: { retrieveEnvelope: () => Promise<string | null | undefined> };
}

const surferDelay = 5000;
const surferPatience = 10_000;
const surferHost = "www.everestjs.net";
const patience = { long: 30_000, short: 2000 };
const envelopeLifetime = 48 * 60 * 60 * 1000;
const displayLifetime = 15 * 60 * 1000;

const surferScheme = () =>
  location.protocol === "https:" ? "https:" : "http:";
/** Whether a message comes from a frame or from a document inside it. */
const isWithin = (
  source: MessageEventSource | null,
  frame: HTMLIFrameElement | undefined
) => {
  let current = source && "parent" in source ? source : undefined;
  while (current && current !== frame?.contentWindow) {
    current = current.parent === current ? undefined : current.parent;
  }
  return Boolean(current);
};

/** The pixel answers with these placeholders filled in. */
const surferAddress = () => {
  const scheme = surferScheme();
  // oxlint-disable-next-line sort-keys -- The service receives this order.
  const wanted = new URLSearchParams({
    google: "__EFGCK__",
    gsurfer: "__EFGSURFER__",
    imsId: "__EFIMSORGID__",
    is_fb_cookie_synced: "__EFFB__",
    optout: "__EFOPTOUT__",
    throttleCookie: "__EFSYNC__",
    time: "__EFTIME__",
    ev_lcc: "__LCC__",
  });
  const query = new URLSearchParams({
    ev_gb: "0",
    url: `${scheme}//${surferHost}/static/pixel_details.html#${wanted}`,
  });
  return `${scheme}//pixel.everesttech.net/1/gr?${query}`;
};

const limited = async (
  signal: AbortSignal,
  delay: number,
  work: Promise<string | null>
) => {
  const limit = Promise.withResolvers<null>();
  const cancel = later(signal, delay, () => limit.resolve(null));
  try {
    return await Promise.race([work, limit.promise]);
  } finally {
    cancel();
  }
};

const waiting = (quick: boolean) => (quick ? patience.short : patience.long);

/** Find the IDs under which Adobe Advertising and its partners know a visitor. */
export const createAdIdentities = (
  { config, logger, page, signal }: Runtime,
  cookie: AdCookie
) => {
  const host: PartnerWindow = window;
  const settings = config.advertising ?? {};
  const found = new Map<AdIdentity, string>();
  const running = new Map<AdIdentity, Promise<string | null>>();
  const crossSite = allowsThirdPartyCookies(navigator.userAgent);

  const askSurfer = () => {
    const { promise, resolve } = Promise.withResolvers<string | null>();
    let frame: HTMLIFrameElement | undefined;
    const receive = ({ data, origin, source }: MessageEvent) => {
      const expected =
        origin === `${surferScheme()}//${surferHost}` &&
        isWithin(source, frame);
      if (!expected || !isText(data)) {
        return;
      }
      const hash = data.indexOf("#");
      const answer = new URLSearchParams(
        hash === -1 ? "" : data.slice(hash + 1)
      );
      const surferId = answer.get("gsurfer") || null;
      const display = answer.get("ev_lcc");
      if (surferId) {
        cookie.set({ surferId });
        if (display && display !== "__LCC__") {
          cookie.set({
            displayClickCookieExpires: Date.now() + displayLifetime,
            ev_lcc: display,
          });
        }
      }
      resolve(surferId);
    };
    // The page comes first, because this frame loads two more documents.
    later(signal, surferDelay, () => {
      window.addEventListener("message", receive, { signal });
      const url = surferAddress();
      void hiddenFrame(signal, { url });
      frame = [...document.querySelectorAll("iframe")].findLast(
        ({ src }) => src === url
      );
      later(signal, surferPatience, () => resolve(null));
    });
    return promise;
  };
  const askId5 = async () => {
    const partnerId = Math.floor(Number(settings.id5PartnerId));
    if (!partnerId) {
      logger.error("Missing partner ID");
      throw new Error("ID5 partner ID is required");
    }
    const { id5 } = page.identityPartners ?? {};
    if (id5) {
      return await id5(partnerId);
    }
    const { ID5 } = host;
    if (!ID5) {
      logger.info("ID5 is not on this page, so its ID is not used.");
      return null;
    }
    const known = ID5.init({ partnerId }).getUserId();
    if (known) {
      return known;
    }
    const { promise, resolve } = Promise.withResolvers<string | null>();
    ID5.init({ partnerId }).onAvailable(
      (status) => resolve(status.getUserId() || null),
      1000
    );
    return await promise;
  };
  const askRampId = async () => {
    const { rampId } = page.identityPartners ?? {};
    const envelope = rampId
      ? await rampId()
      : await host.ats?.retrieveEnvelope();
    // LiveRamp answers with the envelope itself or with JSON around it.
    const inner = textOf(parseFields(envelope)?.["envelope"]) || envelope;
    if (!inner) {
      return null;
    }
    cookie.set({
      rampId: inner,
      rampIdExpires: Date.now() + envelopeLifetime,
    });
    return inner;
  };
  /** Ask once, also when several events need the same answer. */
  const once = async (
    name: AdIdentity,
    stored: () => string | null | undefined,
    ask: (() => Promise<string | null>) | undefined
  ) => {
    const known = found.get(name) || stored();
    if (known) {
      found.set(name, known);
      return known;
    }
    // An answer of the page for another ID can end consent.
    if (!ask || signal.aborted) {
      return null;
    }
    const work = running.get(name) ?? ask();
    running.set(name, work);
    try {
      const answer = await work;
      if (answer) {
        found.set(name, answer);
      }
      return answer;
    } finally {
      running.delete(name);
    }
  };
  return {
    async id5Id(ask: boolean, quick = false) {
      return await once(
        "id5Id",
        () => null,
        ask ? () => limited(signal, waiting(quick), askId5()) : undefined
      );
    },
    async rampId(ask: boolean, quick = false) {
      const possible =
        ask && Boolean(settings.rampIdJSPath || page.identityPartners?.rampId);
      return await once(
        "rampId",
        () => textOf(cookie.rampId()),
        possible
          ? () => limited(signal, waiting(quick), askRampId())
          : undefined
      );
    },
    async surferId(ask: boolean) {
      if (!crossSite) {
        return null;
      }
      return await once(
        "surferId",
        () => textOf(cookie.get("surferId")),
        ask ? askSurfer : undefined
      );
    },
  };
};
export type AdIdentities = ReturnType<typeof createAdIdentities>;
