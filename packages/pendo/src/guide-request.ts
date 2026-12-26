import { later } from "@ownside/core/client";
import { replyText } from "@ownside/core/request";
import type { Fields } from "@ownside/core/values";
import { fieldsOf, isText, listOf, parseFields } from "@ownside/core/values";

import type { Context } from "./context.js";
import { errorOf } from "./context.js";
import { dataAddress, loadPicture, postsData } from "./deliver.js";
import { inOrder } from "./field-order.js";
import type { GuideCache } from "./guide-cache.js";
import { isAnonymousId } from "./identity.js";
import { hour, minute } from "./numbers.js";
import { accountParameter, isPartner } from "./partner.js";
import { checksumOf, squeeze } from "./squeeze.js";
import { version } from "./version.js";

const blockedName = "guides_blocked";
const blocked = "1";
const reachable = "0";
const refusedStatus = 451;
const longestAnswer = 10 * 1024 * 1024;

interface GuideRequestOptions {
  cache: GuideCache;
  context: Context;
  /** False while guides are off. A forced request can still be allowed. */
  isActive: (isForced: boolean) => boolean;
  onAnswer: (answer: Fields, visitorId: string) => void;
  onFailure: () => void;
}
/** Ask the server for the guides of the visitor at the current address. */
export const createGuideRequest = ({
  cache,
  context,
  isActive,
  onAnswer,
  onFailure,
}: GuideRequestOptions) => {
  const { address, apiKey, config, events, host, identity, metadata, report } =
    context;
  const { signal, signed, store } = context;
  let latest = 0;
  let lastAsked = "";
  let pending: (() => void) | undefined;
  let isLoading = false;
  /** Ask with a picture, as for events, so that a server error counts as a failure. */
  const isReachable = async (parameters: Fields) => {
    const known = store.read(blockedName, { localOnly: true });
    if (known) {
      return known === reachable;
    }
    const url = dataAddress(host, "guide.gif", apiKey, parameters);
    try {
      if (events.isUnlocked()) {
        await loadPicture(url);
      }
      store.write(blockedName, reachable, {
        lifetime: 4 * hour,
        localOnly: true,
      });
      return true;
    } catch {
      if (!signal.aborted) {
        store.write(blockedName, blocked, {
          lifetime: 30 * minute,
          localOnly: true,
        });
      }
      return false;
    }
  };
  const ask = async (body: Fields, id: string, limit: AbortSignal) => {
    const jzb = squeeze(body);
    const signature = signed.current();
    const parameters = {
      ct: Date.now(),
      id,
      jzb,
      v: version,
      ...(isPartner(config)
        ? accountParameter(body.accountId, config.value("oemAccountId"))
        : undefined),
    };
    const isLong = postsData(config, jzb, signature);
    const { jzb: _, ...rest } = parameters;
    const response = await fetch(
      dataAddress(host, "guide.json", apiKey, isLong ? rest : parameters),
      isLong
        ? {
            body: JSON.stringify({ events: jzb, ...signature }),
            headers: { "Content-Type": "application/json" },
            method: "POST",
            signal: limit,
          }
        : { signal: limit }
    );
    if (response.status === refusedStatus) {
      events.lock();
    }
    if (!response.ok) {
      throw new Error(`Received status code ${response.status}`);
    }
    return parseFields((await replyText(response, longestAnswer, limit)) ?? "");
  };
  const load = async () => {
    const visitorId = identity.ensureVisitor();
    if (config.flag("dropAnonymous") && isAnonymousId(visitorId)) {
      return;
    }
    latest += 1;
    const request = latest;
    const id = String(request);
    const body: Fields = inOrder(
      "visitorId accountId url oldVisitorId timezoneOffset metadata cachedGuides",
      {
        accountId: identity.account(),
        oldVisitorId: identity.oldVisitor(),
        timezoneOffset: new Date().getTimezoneOffset(),
        url: address.externalize(),
        visitorId,
      }
    );
    if (!config.flag("blockWebSDKMetadata")) {
      body.metadata = metadata.current();
    }
    isLoading = true;
    const timeout = config.value("guides.timeout");
    const limit = AbortSignal.any([
      signal,
      ...(Number.isFinite(timeout)
        ? [AbortSignal.timeout(Number(timeout))]
        : []),
    ]);
    try {
      const kept = await cache.list(visitorId);
      if (signal.aborted || request !== latest) {
        return;
      }
      if (kept.length > 0) {
        body.cachedGuides = kept;
      }
      const [answer, canReport] = await Promise.all([
        ask(body, id, limit),
        isReachable({ ct: Date.now(), jzb: squeeze([]), v: version }),
      ]);
      if (signal.aborted || request !== latest) {
        return;
      }
      isLoading = false;
      if (!answer || !canReport) {
        throw new Error("The guide server could not be reached");
      }
      if (isText(answer.id) && answer.id !== id) {
        return;
      }
      if (Number(answer.statusCode) === refusedStatus) {
        events.lock();
        throw new Error("The server refused this visitor");
      }
      const guides = await cache.complete(
        listOf(answer.guides).map((guide) => fieldsOf(guide)),
        visitorId
      );
      if (!signal.aborted && request === latest) {
        onAnswer({ ...answer, guides }, visitorId);
      }
    } catch (error) {
      if (!signal.aborted && request === latest) {
        isLoading = false;
        report("Pendo could not load guides", errorOf(error));
        onFailure();
      }
    }
  };
  /** `onSkipped` hears that no answer will come. */
  const askLater = (force = false, onSkipped?: () => void) => {
    if (force) {
      lastAsked = "";
    }
    pending?.();
    pending = later(signal, 0, () => {
      pending = undefined;
      const place = address.current();
      const asked = JSON.stringify([
        place,
        identity.visitor(),
        identity.account(),
        checksumOf(JSON.stringify(metadata.current())),
      ]);
      const isLocal = !/^https?:/u.test(place);
      if (!isActive(force) || isLocal || asked === lastAsked) {
        onSkipped?.();
        return;
      }
      lastAsked = asked;
      if (store.read(blockedName, { localOnly: true }) === blocked) {
        onSkipped?.();
      } else {
        void load();
      }
    });
  };
  return {
    askLater,
    isLoading: () => isLoading || pending !== undefined,
    /** Forget what was asked, so that nothing of it is used any more. */
    reset() {
      latest += 1;
      lastAsked = "";
      isLoading = false;
      pending?.();
      pending = undefined;
    },
  };
};
export type GuideRequest = ReturnType<typeof createGuideRequest>;
