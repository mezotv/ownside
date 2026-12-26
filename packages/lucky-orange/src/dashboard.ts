import { later } from "@ownside/core/client";
import { readStorage } from "@ownside/core/storage";
import { fieldsOf, textOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

const patience = 2500;
const trusted = /^https:\/\/(?:[\w-]+\.)*luckyorange\.com$/u;

export interface Assignment {
  /** `core` tracks the visit. The dashboard can ask for another app. */
  app: string;
  dashboard?: { origin: string; window: Window };
}

/** The dashboard opens the page to pick elements or to show a heatmap. */
export const askDashboard = (signal: AbortSignal) => {
  const { promise, resolve } = Promise.withResolvers<Assignment>();
  const chosen = readStorage("localStorage", "lo-debug-app-id");
  const opener: Window | null =
    window.parent === window ? window.opener : window.parent;
  if (chosen || !opener) {
    resolve({ app: chosen || "core" });
    return promise;
  }
  const waiting = new AbortController();
  const finish = (assignment: Assignment) => {
    waiting.abort();
    resolve(assignment);
  };
  const cancel = later(signal, patience, () => finish({ app: "core" }));
  window.addEventListener(
    "message",
    ({ data, origin }: MessageEvent<Fields>) => {
      const { appid, name, payload, type } = fieldsOf(data);
      if (!trusted.test(origin)) {
        return;
      }
      if (type === "LO::APPID" || (name === "getAppId" && payload)) {
        cancel();
        finish({
          app: textOf(appid) ?? textOf(fieldsOf(payload).appId) ?? "core",
          dashboard: { origin, window: opener },
        });
      }
    },
    { signal: AbortSignal.any([signal, waiting.signal]) }
  );
  // The origin of the dashboard is not known yet, so this question holds no data.
  opener.postMessage({ name: "getAppId", type: "LO::APPID" }, "*");
  return promise;
};

/** Heatmaps show a copy of the page, which must not count as a visit. */
export const isHeatmap = () => {
  const host: Window & { LO_HEATMAP_CONTEXT?: boolean } = window;
  if (host.LO_HEATMAP_CONTEXT) {
    return true;
  }
  try {
    const parent: Window & { LO_Heatmap?: object } = window.parent;
    return Boolean(parent.LO_Heatmap);
  } catch {
    // A page of another origin shows this one.
    return false;
  }
};
