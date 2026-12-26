import { every, later } from "@ownside/core/client";
import { compact, fieldsOf, numberOf } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import type { Engine } from "./engine.js";
import type { Host } from "./host.js";
import type { Message } from "./messages.js";
import { pathOf } from "./page-facts.js";

const page = (): Host => window;
const auryc = (time: number) => {
  const { isOver, sampled, sessionId, siteId } =
    page().auryc?.getSessionMetadata() ?? {};
  return sampled && !isOver
    ? `auryc:${encodeURIComponent(`${siteId}/${sessionId}/${time}`)}`
    : undefined;
};
const logRocket = (time: number, engine: Engine) => {
  let address = "";
  page()._lr_surl_cb?.((url) => {
    address = url;
  });
  if (!address) {
    return;
  }
  const [, organization, app, , session, tab] =
    pathOf(address)?.split("/") ?? [];
  if (!organization || !app || !session || !tab) {
    engine.logger.warn(`Heap: unexpected LogRocket address ${address}`);
    return;
  }
  const parts = [organization, app, session, tab, time].join("/");
  return `logrocket:${encodeURIComponent(parts)}`;
};
const contentsquare = (): Fields | undefined => {
  const session = fieldsOf(page()._uxa?.push?.(["getSessionData"]));
  const { pageNumber, projectId, relativeTimestamp, sessionNumber, userId } =
    session;
  if (!projectId || !userId || !sessionNumber || !pageNumber) {
    return undefined;
  }
  return compact({
    cs_pid: String(projectId),
    cs_pvid: String(pageNumber),
    cs_sn: String(sessionNumber),
    cs_ts:
      relativeTimestamp === undefined || relativeTimestamp === null
        ? undefined
        : String(relativeTimestamp),
    cs_uu: String(userId),
  });
};
const contentsquareLink = (session: Fields | undefined) => {
  if (!session) {
    return;
  }
  const { cs_pid, cs_pvid, cs_sn, cs_ts, cs_uu } = session;
  const parts = [cs_pid, cs_uu, cs_sn, cs_pvid, String(cs_ts)].join("/");
  return `cs:${encodeURIComponent(parts)}`;
};

/** Tell Heap where a replay product on the same page recorded this moment. */
export const linkReplays = (engine: Engine, messages: readonly Message[]) =>
  messages.map((message): Message => {
    const time = numberOf(message.data.time) ?? 0;
    const link = [
      auryc(time),
      logRocket(time, engine),
      contentsquareLink(contentsquare()),
    ]
      .filter(Boolean)
      .join(";");
    // Heap asks Contentsquare twice for each message.
    const session = contentsquare();
    return link
      ? {
          ...message,
          data: {
            ...message.data,
            cs_properties: session ?? {},
            session_replay: link,
          },
        }
      : message;
  });

/** Give Auryc the user of Heap, now or as soon as Auryc is ready. */
export const announceUser = (engine: Engine, id: string, isNew: boolean) => {
  const announce = () => {
    const { auryc: product } = page();
    if (!product?.addUserProperties || !product.clearUserCookie) {
      return false;
    }
    if (isNew) {
      product.clearUserCookie(false);
    }
    product.addUserProperties({ heap_user_id: id });
    return true;
  };
  if (announce()) {
    return;
  }
  const cancel = every(engine.signal, 500, () => {
    if (announce()) {
      cancel();
    }
  });
  later(engine.signal, 5000, cancel);
};
/** What `getReplayId` returns: a link to the current Auryc recording. */
export const replayId = (): Value => {
  const { auryc: product } = page();
  if (!product) {
    return "Auryc object is not present in this window";
  }
  const { isOver, replayUrl, sampled, sessionId, siteId } =
    product.getSessionMetadata();
  return sampled && !isOver
    ? {
        aurycParams: encodeURIComponent(`${siteId}/${sessionId}/${Date.now()}`),
        replayUrl,
      }
    : "Session Replay is not active or is over for this session.";
};
