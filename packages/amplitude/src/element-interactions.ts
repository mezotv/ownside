import { later } from "@ownside/core/client";
import type { Fields } from "@ownside/core/values";

import type { Diagnostics } from "./diagnostics.js";
import { ElementData } from "./element-data.js";
import {
  closestTracked,
  createFilter,
  defaultActionClicks,
  defaultSelectors,
  isActionPage,
  readPageRules,
} from "./element-rules.js";
import type { Rules } from "./element-rules.js";
import type { ActionType, ElementOptions, PageActions } from "./options.js";
import { applyPageActions } from "./page-actions.js";
import { observeReactions } from "./page-changes.js";
import type { EventPlugin } from "./plugin.js";
import { named } from "./properties.js";
import { trackViewport } from "./viewport.js";

export const elementVersion = "1.28.2";
const reactionTime = 500;
const defaultExposure = 150;

/** Reports clicks and changes of elements, and what the visitor saw. */
export const elementsPlugin = (
  options: ElementOptions = {},
  diagnostics?: Diagnostics
): EventPlugin => {
  let controller = new AbortController();
  diagnostics?.setTag("plugin.autocapture.version", elementVersion);
  return {
    name: "@amplitude/plugin-autocapture-browser",
    setup(settings, client) {
      controller = new AbortController();
      const { signal } = controller;
      const data = new ElementData(
        options.maskTextRegex,
        options.dataAttributePrefix,
        diagnostics
      );
      const selectors = options.cssSelectorAllowlist ?? defaultSelectors;
      const actionSelectors =
        options.actionClickAllowlist ?? defaultActionClicks;
      const rules: Rules = {
        pageUrlAllowlist: options.pageUrlAllowlist,
        pageUrlExcludelist: readPageRules(options.pageUrlExcludelist),
        shouldTrackEventResolver: options.shouldTrackEventResolver,
      };
      const isTracked = createFilter(rules, selectors);
      const isActionTracked = createFilter(rules, actionSelectors);
      let actions: PageActions = options.pageActions ?? {};
      const { remoteConfigClient } = settings;
      if (settings.fetchRemoteConfig && remoteConfigClient) {
        remoteConfigClient.subscribe(
          "configs.analyticsSDK.pageActions",
          (config) => {
            // SAFETY: Amplitude validates page actions before it publishes them, and matching ignores unknown members.
            actions = { ...actions, ...(config as PageActions | undefined) };
          }
        );
        remoteConfigClient.subscribe(
          "configs.analyticsSDK.elementSelector",
          (config) => data.selector.update(config, settings.loggerProvider)
        );
      }

      const describe = (action: ActionType, element: Element) =>
        data.properties(action, element);
      const report = (name: string, properties: Fields) =>
        client.track(named(name), properties);
      const enrich = (
        action: ActionType,
        element: Element,
        properties: Fields
      ) => applyPageActions(actions, data, action, element, properties);

      let waiting:
        | { cancel: () => void; element: Element; properties: Fields }
        | undefined;
      const stopWaiting = () => {
        waiting?.cancel();
        waiting = undefined;
      };
      document.addEventListener(
        "click",
        ({ target }) => {
          const element = closestTracked(target, selectors);
          if (element && isTracked("click", element)) {
            const properties = describe("click", element);
            report("Element Clicked", enrich("click", element, properties));
            return;
          }
          const candidate = closestTracked(target, actionSelectors);
          if (candidate && isActionTracked("click", candidate)) {
            stopWaiting();
            const cancel = later(signal, reactionTime, stopWaiting);
            waiting = {
              cancel,
              element: candidate,
              properties: describe("click", candidate),
            };
          }
        },
        { capture: true, signal }
      );
      document.addEventListener(
        "change",
        ({ target }) => {
          const element = closestTracked(target, selectors);
          if (element && isTracked("change", element)) {
            report("Element Changed", describe("change", element));
          }
        },
        { capture: true, signal }
      );
      observeReactions(signal, () => {
        const click = waiting;
        stopWaiting();
        if (click) {
          // The click can lead to a page that must not be described.
          report(
            "Element Clicked",
            isActionPage(rules)
              ? describe("click", click.element)
              : click.properties
          );
        }
      });

      if (options.viewportContentUpdated?.enabled !== false) {
        trackViewport({
          client,
          data,
          exposureDuration:
            options.viewportContentUpdated?.exposureDuration ??
            options.exposureDuration ??
            defaultExposure,
          rules,
          selectors,
          signal,
        });
      }
    },
    teardown: () => controller.abort(),
  };
};
