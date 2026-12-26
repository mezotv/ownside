import { later } from "@ownside/core/client";

import { observeThrashing } from "./cursor.js";
import { closestOf } from "./dom.js";
import { ElementData } from "./element-data.js";
import {
  closestTracked,
  createFilter,
  isActionPage,
  isPageWanted,
} from "./element-rules.js";
import type { ClickListOptions, FrustrationOptions } from "./options.js";
import { observeReactions } from "./page-changes.js";
import { observePageErrors } from "./page-errors.js";
import type { EventPlugin } from "./plugin.js";
import { labeled, named } from "./properties.js";
import { observeRageClicks } from "./rage-clicks.js";
import type { TrackedClick } from "./rage-clicks.js";

const interactive = [
  'input[type="button"]',
  'input[type="submit"]',
  'input[type="reset"]',
  'input[type="image"]',
  'input[type="file"]',
  "a",
  "button",
  '[role="button"]',
  '[role="link"]',
  '[role="menuitem"]',
  '[role="menuitemcheckbox"]',
  '[role="menuitemradio"]',
  '[role="option"]',
  '[role="tab"]',
  '[role="treeitem"]',
  '[contenteditable="true" i]',
];
const deadDelay = 3000;
const errorDelay = 2000;
const thrashing = { changes: 20, minimum: 5, slowest: 4000, threshold: 2000 };

type Choice = boolean | ClickListOptions | null | undefined;
const selectorsOf = (choice: Choice, defaults: string[]) =>
  (choice instanceof Object ? choice.cssSelectorAllowlist : undefined) ??
  defaults;

const isInSelection = () => {
  const active = document.activeElement;
  if (
    active instanceof HTMLTextAreaElement ||
    active instanceof HTMLInputElement
  ) {
    try {
      return active.selectionStart !== active.selectionEnd;
    } catch {
      return false;
    }
  }
  return getSelection()?.isCollapsed === false;
};
const showsPointer = (target: EventTarget | null): target is Element =>
  target instanceof Element && getComputedStyle(target).cursor === "pointer";
const staysOnPage = ({ button, target }: PointerEvent) =>
  button === 0 &&
  target instanceof Element &&
  !closestOf(target, 'a[target="_blank"]');

/** Reports signs that a visitor is stuck: rage, dead and error clicks, and a thrashed cursor. */
export const frustrationPlugin = (
  options: FrustrationOptions = {}
): EventPlugin => {
  let controller = new AbortController();
  const {
    dataAttributePrefix,
    deadClicks = true,
    errorClicks,
    maskTextRegex,
    rageClicks = true,
    thrashedCursor,
  } = options;
  const wanted = {
    dead: deadClicks ? selectorsOf(deadClicks, interactive) : [],
    error: errorClicks ? selectorsOf(errorClicks, interactive) : [],
    rage: rageClicks ? selectorsOf(rageClicks, ["*"]) : [],
  };
  const all = [...new Set([...wanted.rage, ...wanted.dead, ...wanted.error])];
  return {
    name: "@amplitude/plugin-frustration-browser",
    setup(settings, client) {
      controller = new AbortController();
      const { signal } = controller;
      const data = new ElementData(maskTextRegex, dataAttributePrefix);
      if (settings.fetchRemoteConfig) {
        settings.remoteConfigClient?.subscribe(
          "configs.analyticsSDK.elementSelector",
          (config) => data.selector.update(config, settings.loggerProvider)
        );
      }
      const isDeadTracked = createFilter(options, wanted.dead);
      const isErrorTracked = createFilter(options, wanted.error);
      const isRageTracked = createFilter(options, wanted.rage);

      const rage = observeRageClicks(signal, (properties, time) =>
        client.track(named("Rage Click"), properties, { time })
      );
      let stopDead: (() => void) | undefined;
      let failed: { cancel: () => void; click: TrackedClick } | undefined;
      const forgetClick = () => {
        failed?.cancel();
        failed = undefined;
      };
      const checkDead = ({
        element,
        event,
        properties,
        time,
      }: TrackedClick) => {
        stopDead ??= later(signal, deadDelay, () => {
          stopDead = undefined;
          client.track(
            named("Dead Click"),
            {
              // The click can lead to a page that must not be described.
              ...(isActionPage(options)
                ? data.properties("click", element)
                : properties),
              ...labeled({ X: event.clientX, Y: event.clientY }),
            },
            { time }
          );
        });
      };
      document.addEventListener(
        "pointerdown",
        (event) => {
          const element = showsPointer(event.target)
            ? event.target
            : closestTracked(event.target, all);
          if (!element) {
            return;
          }
          const click = {
            element,
            event,
            properties: data.properties("click", element),
            time: Date.now(),
          };
          if (rageClicks && isRageTracked("click", element)) {
            rage.add(click);
          }
          if (!staysOnPage(event)) {
            return;
          }
          if (deadClicks && isDeadTracked("click", element)) {
            checkDead(click);
          }
          if (errorClicks && isErrorTracked("click", element)) {
            forgetClick();
            failed = { cancel: later(signal, errorDelay, forgetClick), click };
          }
        },
        { capture: true, signal }
      );
      document.addEventListener(
        "selectionchange",
        () => {
          if (isInSelection()) {
            rage.clear();
          }
        },
        { signal }
      );
      observeReactions(signal, () => {
        stopDead?.();
        stopDead = undefined;
      });
      if (errorClicks) {
        observePageErrors(signal, (details) => {
          if (failed) {
            const { properties } = failed.click;
            forgetClick();
            if (!isActionPage(options)) {
              return;
            }
            client.track(named("Error Click"), {
              ...labeled(details),
              ...properties,
            });
          }
        });
      }
      if (thrashedCursor) {
        const { directionChanges, threshold } =
          thrashedCursor === true ? {} : thrashedCursor;
        observeThrashing({
          changes: Math.max(
            directionChanges || thrashing.changes,
            thrashing.minimum
          ),
          isCounted: () => isPageWanted(options),
          signal,
          thrashed: (time) => {
            if (isPageWanted(options)) {
              client.track(named("Thrashed Cursor"), undefined, { time });
            }
          },
          threshold: Math.min(
            threshold || thrashing.threshold,
            thrashing.slowest
          ),
        });
      }
    },
    teardown: () => controller.abort(),
  };
};
