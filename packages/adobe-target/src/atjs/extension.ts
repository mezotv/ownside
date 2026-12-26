import type { Fields, Value } from "@ownside/core/values";
import { fieldsOf, isFields, parseFields } from "@ownside/core/values";

import { present } from "./checks.js";
import {
  createTarget,
  disabledApi,
  exposeTarget,
  hasTarget,
} from "./client.js";
import { targetEvents } from "./events.js";
import { cookieNames } from "./identity.js";
import type { Library } from "./library.js";
import { createOptIn } from "./opt-in.js";
import { resolveSettings } from "./settings.js";
import { forgetTelemetry } from "./telemetry.js";
import type {
  TargetGlobalSettings,
  AtjsHooks,
  TargetHost,
  TargetSettings,
} from "./types.js";

const longestTimeout = 99_999;
const messages = {
  alreadyInitialized: "AT: Adobe Target has already been initialized.",
  deliveryDisabled:
    "AT: Adobe Target content delivery is disabled. Update your DOCTYPE to support Standards mode.",
  noRequest:
    "AT: Target library is either not loaded or disabled, no request will be executed",
};

/** The tracker of an Analytics extension, before its first request. */
interface Tracker {
  abort?: boolean;
}
type Augment = (change: (tracker: Tracker) => Promise<void>) => void;
type Run = <Settings>(settings: Settings) => void;

/** The parts of a Tags library that the extension uses. */
export interface TagsContext<Shared> {
  page: {
    host: Window;
    remember?: (name: string) => void;
    signal: AbortSignal;
    track: (work: Promise<void>) => void;
  };
  turbineFor: (extension: string) => {
    getExtensionSettings: () => object;
    getSharedModule: (extension: string, module: string) => Shared;
    logger: { warn: (...message: string[]) => void };
  };
}
export interface TargetExtension {
  displayName: string;
  use: (
    path: string
  ) => { displayName: string; name: string; run: Run } | undefined;
}

/** Settings reach JSON first, so a copy through JSON checks them. */
const readSettings = <Settings>(settings: Settings): Fields =>
  parseFields(JSON.stringify(settings)) ?? {};
const readParams = <Settings>(settings: Settings) => {
  const { params } = readSettings(settings);
  const found: Fields = {};
  for (const [name, param] of Object.entries(fieldsOf(params))) {
    const isChoice =
      isFields(param) && "value" in param && present(param["checked"]);
    const value: Value = isChoice ? param["value"] : param;
    // A ticked box says to leave the parameter out when it has no value.
    if (!(isChoice && param["checked"] && value === "")) {
      found[name] = value;
    }
  }
  return found;
};
const checkTimeout = (timeout: number | undefined) => {
  const value = Number(timeout);
  return Number.isNaN(value)
    ? 3000
    : Math.min(longestTimeout, Math.max(0, value));
};

/** Hold the first Analytics request until Target answers. A redirect cancels it. */
const holdAnalytics = (
  augment: Augment,
  timeout: number,
  signal: AbortSignal
) => {
  const { promise, resolve } = Promise.withResolvers<boolean>();
  const settled = new AbortController();
  const listening = { signal: AbortSignal.any([signal, settled.signal]) };
  const finish = (redirects: boolean) => {
    settled.abort();
    resolve(redirects);
  };
  const timer = setTimeout(() => finish(false), timeout);
  settled.signal.addEventListener("abort", () => clearTimeout(timer));
  signal.addEventListener("abort", () => finish(false), {
    once: true,
    signal: settled.signal,
  });
  document.addEventListener(
    targetEvents.REQUEST_SUCCEEDED,
    (event) =>
      finish(event instanceof CustomEvent && event.detail?.redirect === true),
    listening
  );
  document.addEventListener(
    targetEvents.REQUEST_FAILED,
    () => finish(false),
    listening
  );
  augment(async (tracker) => {
    if (await promise) {
      tracker.abort = true;
    }
  });
};

/** Run the Adobe Target v2 extension of a Tags property with this package. */
export const createTargetExtension =
  (hooks: AtjsHooks = {}) =>
  <Shared>({ page, turbineFor }: TagsContext<Shared>): TargetExtension => {
    const { signal } = page;
    // SAFETY: Every member that Target adds to the page is optional.
    const host = page.host as TargetHost;
    const turbine = turbineFor("adobe-target-v2");
    const params: Fields = {};
    const pageLoadParams: Fields = {};
    let settings: TargetSettings = {};
    let use: ((task: (library: Library) => void) => void) | undefined;
    const complete = (overrides: TargetGlobalSettings = {}) =>
      resolveSettings(
        { ...settings, globalMboxParams: pageLoadParams, mboxParams: params },
        overrides
      );
    let config = complete();

    const load: Run = () => {
      if (hasTarget(host)) {
        turbine.logger.warn(messages.alreadyInitialized);
        signal.addEventListener(
          "abort",
          exposeTarget(host, false, disabledApi())
        );
        return;
      }
      const { targetSettings } = readSettings(turbine.getExtensionSettings());
      // SAFETY: Target's own form in Tags writes the settings of a property.
      settings = fieldsOf(targetSettings) as TargetSettings;
      config = complete(host.targetGlobalSettings);
      config = { ...config, timeout: checkTimeout(config.timeout) };
      if (!config.enabled) {
        turbine.logger.warn(messages.deliveryDisabled);
        signal.addEventListener(
          "abort",
          exposeTarget(host, false, disabledApi())
        );
        return;
      }
      const target = createTarget(
        host,
        () => config,
        hooks,
        () => {
          // Another action of the rule loads the offers of the page.
        }
      );
      signal.addEventListener("abort", exposeTarget(host, true, target.api));
      for (const name of cookieNames) {
        page.remember?.(name);
      }
      target.consent(true);
      signal.addEventListener("abort", () => {
        target.dispose();
        forgetTelemetry();
      });
      ({ use } = target);
      page.track(target.flush());
      if (createOptIn(host, () => config).allowsTarget()) {
        const augment = turbine.getSharedModule(
          "adobe-analytics",
          "augment-tracker"
        );
        if (augment) {
          // SAFETY: The Analytics extension shares this function under this name.
          holdAnalytics(augment as Augment, config.timeout, signal);
        }
      }
    };
    const firePageLoad: Run = (given) => {
      if (!use) {
        turbine.logger.warn(messages.noRequest);
        return;
      }
      const { bodyHiddenStyle, bodyHidingEnabled } =
        // SAFETY: Target's own form in Tags writes the settings of this action.
        readSettings(given) as TargetSettings;
      settings = {
        ...settings,
        ...(bodyHiddenStyle !== undefined && { bodyHiddenStyle }),
        ...(bodyHidingEnabled !== undefined && { bodyHidingEnabled }),
      };
      config = {
        ...complete(host.targetGlobalSettings),
        timeout: config.timeout,
      };
      use((library) => {
        library.loadPage();
        page.track(library.flush());
      });
    };
    const modules = new Map([
      [
        "addPageLoadParams",
        {
          displayName: "Add Params to Page Load Request",
          name: "add-page-load-params",
          run: <Settings>(given: Settings) => {
            Object.assign(pageLoadParams, readParams(given));
          },
        },
      ],
      [
        "addParams",
        {
          displayName: "Add Params to All Requests",
          name: "add-params",
          run: <Settings>(given: Settings) => {
            Object.assign(params, readParams(given));
          },
        },
      ],
      [
        "firePageLoad",
        {
          displayName: "Fire Page Load Request",
          name: "fire-page-load",
          run: firePageLoad,
        },
      ],
      [
        "loadTarget",
        { displayName: "Load Target", name: "load-target", run: load },
      ],
    ]);
    return {
      displayName: "Adobe Target v2",
      use: (path) => modules.get(path.replaceAll(/^.*\/|\.js$/gu, "")),
    };
  };
