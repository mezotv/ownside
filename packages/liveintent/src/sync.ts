import { later } from "@ownside/core/client";
import { hiddenFrame } from "@ownside/core/frames";

import type { Registration } from "./commands.js";
import { hubVersion, syncUrl } from "./endpoints.js";
import { liveConnectError } from "./failures.js";
import { saveSyncState, syncState } from "./identity-storage.js";
import { Query } from "./query.js";
import { appliesText } from "./requests.js";
import type { Visit } from "./requests.js";

const frameId = "li_sync_frame";
const answerTime = 250;

export interface SyncMember {
  failed: (error: Error) => void;
  registration: Registration;
  visit: Visit;
  visitor: string | undefined;
}

/** One frame serves every client. Later clients win where only one value fits. */
const frameUrl = (members: SyncMember[], last: SyncMember) => {
  const application = members.find(
    ({ registration: { integration } }) =>
      integration.type === "application" && integration.appId
  );
  const appId = application?.registration.integration.appId;
  const { consent } = (application ?? last).visit;
  const timeout = Math.max(
    ...members.map(
      ({ registration }) => registration.pixelSyncSettings.pixelTimeout ?? 0
    )
  );
  const query = new Query().keep("duid", last.visitor).keep("appId", appId);
  for (const { registration } of members) {
    const { distributorId, type } = registration.integration;
    if (type === "distributor") {
      query.add("ds", distributorId);
    }
  }
  return `${syncUrl}?${query
    .keep(
      "euns",
      Number(
        members.some(({ registration }) => registration.pixelSyncSettings.euns)
      )
    )
    .keep("pt", timeout || undefined)
    .keep("s", syncState() ?? "")
    .keep("us_privacy", consent.usp)
    .keep("gdpr", appliesText(consent))
    .keep("gdpr_consent", consent.gdpr?.text)
    .keep("gpp_s", consent.gpp?.text)
    .keep("gpp_as", consent.gpp?.sections.join(","))
    .keep("version", hubVersion)
    .keep("cd", last.visit.domain)
    .keep("pv", last.visit.pageViewId)}`;
};

/** Open LiveIntent's partner sync page in a hidden frame and save the state it returns. */
export const syncPartners = async (
  signal: AbortSignal,
  members: SyncMember[]
) => {
  const last = members.at(-1);
  if (!last || document.querySelector(`#${frameId}`)) {
    return;
  }
  const { origin } = new URL(syncUrl);
  let answered = false;
  window.addEventListener(
    "message",
    ({ data, origin: sender }: MessageEvent<string | object | null>) => {
      if (sender !== origin || !data || data !== String(data)) {
        return;
      }
      answered = true;
      const text = String(data).replaceAll("+", "%2B");
      for (const state of new URLSearchParams(text).getAll("_li_ss")) {
        saveSyncState(state, last.visit.domain);
      }
    },
    { signal }
  );
  const loaded = await hiddenFrame(signal, {
    attributes: { id: frameId, title: "data" },
    url: frameUrl(members, last),
  });
  if (loaded) {
    later(signal, answerTime, () => {
      if (!answered) {
        last.failed(
          liveConnectError(
            "SyncContainerLoadError",
            "Error while loading sync container"
          )
        );
      }
    });
  }
};
