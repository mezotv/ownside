import { fieldsOf } from "@ownside/core/values";
import type { Value } from "@ownside/core/values";

import type { ClarityBridge, ClarityMetadata } from "./types.js";

const microsoft = /^https:\/\/(?:[^./]+\.)+microsoft\.com(?::\d+)?$/iu;
const question = "GET_CONVERSIONS_PROJECT_ID";
/** Tell Microsoft Ads which Clarity project the page uses, when it opened the page to debug the tag. */
export const shareProject = (
  clarity: ClarityBridge,
  tag: string,
  signal: AbortSignal
) => {
  const done = new AbortController();
  let asked = false;
  window.addEventListener(
    "message",
    ({ data, origin, source }: MessageEvent<Value>) => {
      const opener: Window | null = window.opener;
      const { tagId, type } = fieldsOf(data);
      if (
        asked ||
        !opener ||
        source !== opener ||
        !microsoft.test(origin) ||
        type !== question ||
        tagId !== tag
      ) {
        return;
      }
      asked = true;
      const reply = (metadata?: ClarityMetadata) => {
        if (signal.aborted) {
          return;
        }
        if (!metadata?.projectId) {
          asked = false;
          return;
        }
        opener.postMessage(
          {
            projectId: metadata.projectId,
            tagId: tag,
            type: "ACK_CONVERSIONS_PROJECT_ID",
          },
          origin
        );
        done.abort();
      };
      clarity("metadata", reply, false, true);
    },
    { signal: AbortSignal.any([signal, done.signal]) }
  );
};

/** Share the UET page ID and ad storage state with a Clarity client. */
export const bridgeClarity = (
  clarity: ClarityBridge,
  pageId: () => string,
  signal: AbortSignal
) => {
  let current = pageId();
  const share = () => clarity("set", "_uetmid", current);
  const announce = () => {
    share();
    clarity("metadata", share, false, true);
  };
  announce();
  document.addEventListener(
    "UetEvent",
    () => {
      if (pageId() !== current) {
        current = pageId();
        announce();
      }
    },
    { signal }
  );
  document.addEventListener(
    "UetConsent",
    (event) => {
      // SAFETY: Only this package and the vendor script dispatch UetConsent.
      const { detail } = event as CustomEvent<{ adStorageConsent: boolean }>;
      const status = detail.adStorageConsent ? "granted" : "denied";
      clarity("consentv2", { ad_Storage: status, source: 102 });
    },
    { signal }
  );
};
