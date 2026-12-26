import { later } from "@ownside/core/client";
import { fieldsOf, isNumber, listOf, textOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import { matchesAddress, matchesAnyAddress } from "./addresses.js";
import type {
  ActionCallback,
  Trait,
  TraitContext,
} from "./experience-types.js";
import { actionsIn, localized, reasonOf } from "./experience-types.js";
import { readTab, tab, writeTab } from "./keys.js";

const longest = 300_000;

/** Where a step wants to be shown. */
const navigationOf = (
  step: TraitContext["step"] | undefined,
  locale: string | undefined
): Fields => {
  const trait = listOf(step?.getConfig().traits)
    .map(fieldsOf)
    .find(({ type }) => type === "@appcues/navigation");
  return localized(fieldsOf(trait?.config), locale);
};
const redirectOf = ({ type, url }: Fields) =>
  type === "redirect" && url ? String(url) : undefined;
const patternOf = ({ type, urlPattern }: Fields) =>
  type === "waitForUrl" ? textOf(urlPattern) : undefined;
const idOf = (step: TraitContext["step"] | undefined) =>
  textOf(step?.getConfig().id);

/** Show the steps one after the other. */
export const sequential: Trait = ({ addHook, registerAction }) => {
  const recorded = new Set<string>();
  let index = 0;
  let isBackward = false;

  /** Remember the step for the page that a link of this step can open. */
  const arm = (
    { fromHostElement, getLocaleId, navigation, steps }: TraitContext,
    wanted: number,
    fromPage: boolean
  ) => {
    navigation.dropResume();
    const id = idOf(steps[wanted]);
    if (id === undefined) {
      return;
    }
    const here = location.href;
    const locale = getLocaleId();
    const next = navigationOf(steps[wanted], locale);
    const isLink = fromPage && Boolean(fromHostElement);
    const found = { resolved: true, resumeOnNextLoad: isLink, stepId: id };
    const redirect = redirectOf(next);
    if (redirect) {
      if (matchesAddress(redirect, here)) {
        navigation.arm({ ...found, urlPattern: redirect });
      }
      return;
    }
    const urlPattern = patternOf(next);
    if (!urlPattern) {
      return;
    }
    const limit = isNumber(next.pageCheckLimit)
      ? next.pageCheckLimit
      : undefined;
    const save = (isFound: boolean) =>
      navigation.arm({
        ...(isFound ? found : { resolved: false, stepId: id }),
        pageCheckLimit: limit,
        urlPattern,
      });
    const isHere = matchesAnyAddress(urlPattern, here);
    const current = patternOf(navigationOf(steps[index], locale));
    if (wanted === index) {
      if (isHere) {
        save(true);
      }
      return;
    }
    if (!current) {
      if (isHere || isLink) {
        save(isHere);
      }
      return;
    }
    const hasLeft = !matchesAnyAddress(current, here);
    if (fromPage) {
      save(hasLeft);
    } else if (hasLeft || isHere) {
      save(true);
    }
  };
  /** An earlier step belongs to the page on which it was shown. */
  const returnTo = (
    { getLocaleId, navigation, steps }: TraitContext,
    wanted: number
  ) => {
    const stepId = idOf(steps[wanted]);
    if (
      stepId === undefined ||
      redirectOf(navigationOf(steps[wanted], getLocaleId()))
    ) {
      return false;
    }
    const url = navigation.returnAddress(stepId);
    if (!url || !navigation.prepareReturn({ stepId, url })) {
      return false;
    }
    steps[index]?.stop(() => {
      void navigation.return();
    }, "return");
    return true;
  };
  const advance: ActionCallback = (_config, context, cause) => {
    const { navigation, steps } = context;
    if (navigation.isReturning()) {
      return;
    }
    isBackward = false;
    arm(context, index + 1, true);
    const isLast = index === steps.length - 1;
    steps[index]?.stop(
      isLast
        ? undefined
        : () => {
            index += 1;
            steps[index]?.start();
          },
      reasonOf(cause)
    );
  };
  const goBack: ActionCallback = (_config, context, cause) => {
    const { navigation, steps } = context;
    if (navigation.isReturning()) {
      return;
    }
    isBackward = true;
    // Only the visitor can go back to another page, not a step that failed.
    const isAsked = cause instanceof Event;
    if (index === 0 || (isAsked && returnTo(context, index - 1))) {
      return;
    }
    arm(context, index - 1, false);
    steps[index]?.stop(() => {
      index -= 1;
      steps[index]?.start();
    }, reasonOf(cause));
  };

  addHook("experience.begin", ({ getTraitConfig, navigation, steps }) => {
    const { startStepId } = getTraitConfig();
    recorded.clear();
    const known = startStepId
      ? steps.findIndex((step) => idOf(step) === startStepId)
      : -1;
    if (known === -1) {
      navigation.clearAddresses();
    }
    index = Math.max(0, known);
    steps[index]?.start();
  });
  addHook("step.postrender", ({ getLocaleId, navigation, step, steps }) => {
    const id = idOf(step);
    if (
      id === undefined ||
      recorded.has(id) ||
      steps.length < 2 ||
      redirectOf(navigationOf(step, getLocaleId()))
    ) {
      return;
    }
    recorded.add(id);
    navigation.recordAddress(id);
  });
  addHook("step.end", ({ step }) => {
    recorded.delete(idOf(step) ?? "");
  });
  registerAction("next", advance);
  registerAction("prev", goBack);
  registerAction("skip", (config, context, cause) =>
    (isBackward ? goBack : advance)(config, context, cause)
  );
  registerAction("goTo", ({ stepId }, context, cause) => {
    const { fromHostElement, navigation, step, steps } = context;
    const wanted = steps.findIndex((item) => idOf(item) === stepId);
    if (navigation.isReturning() || wanted === -1) {
      return;
    }
    isBackward = false;
    arm(context, wanted, Boolean(fromHostElement));
    step.stop(() => {
      index = wanted;
      steps[index]?.start();
    }, reasonOf(cause));
  });
};

/** Wait before the step shows, at most five minutes. */
export const delay: Trait = ({ addHook }, { duration }) => {
  addHook("step.begin", async ({ signal }) => {
    if (duration) {
      const { promise, resolve } = Promise.withResolvers<boolean>();
      later(signal, Math.min(Number(duration), longest), () => resolve(true));
      await promise;
    }
  });
};
/** Go to the page of the step, or wait for the visitor to open it. */
export const navigation: Trait = ({ addHook }, config) => {
  addHook("step.begin", async (context) => {
    if (!config.type) {
      return;
    }
    try {
      await context.navigation.go(config);
    } catch (error) {
      context.reportError(
        error instanceof Error ? error.message : "Navigation failed"
      );
    }
  });
};
/** Go on when the target of a step does not appear. */
export const advanceOnError: Trait = ({ addHook }, config) => {
  let cancel: (() => void) | undefined;
  const stop = () => cancel?.();
  addHook("step.error", (context) => {
    stop();
    const [action] = actionsIn([config.action]);
    const wanted = Number(config.duration ?? 500);
    if (!action) {
      return;
    }
    const wait = Number.isFinite(wanted) ? wanted : 500;
    cancel = later(context.signal, Math.min(Math.max(wait, 0), longest), () => {
      const isNext = action.type === "@appcues/sequential.next";
      const type = isNext ? "@appcues/sequential.skip" : action.type;
      void context.getAction(type)?.(action.config, context, "error");
    });
  });
  addHook("step.prebegin", stop);
  addHook("step.end", stop);
};

const keyOf = ({ getExperienceId }: TraitContext) =>
  `${tab.dismissed}${getExperienceId()}`;
/** Do not show an experience again that the visitor has dismissed. */
export const dismissible: Trait = (
  { addHook, registerAction },
  { strategy = "permanent" }
) => {
  addHook("experience.begin", (context) => {
    if (strategy === "session" && readTab(keyOf(context)) === "1") {
      context.stopExperience();
    }
  });
  registerAction("dismiss", (_config, context) => {
    if (strategy === "session") {
      writeTab(keyOf(context), "1");
    } else if (strategy === "permanent") {
      context.updateUserProfile({ [keyOf(context)]: "permanently_dismissed" });
    }
    context.stopExperience();
  });
};
/** The reports that the content itself can send. */
export const coreEvents: Trait = ({ registerAction }) => {
  registerAction("step_seen", (_config, { step }) => step.seen());
  registerAction("extended_event", ({ name, ...properties }, { step }) =>
    step.extendedEvent(String(name), properties)
  );
  registerAction(
    "step_interaction",
    ({ interactionData, interactionType }, { step }) =>
      step.interaction(interactionType, interactionData)
  );
  registerAction("experience_dismissed", (_config, { step }) =>
    step.dismissExperience()
  );
  registerAction("experience_snoozed", (_config, { step }) =>
    step.snoozeExperience()
  );
};
/** Run actions when the launchpad closes. */
export const middlewareEvents: Trait = ({ addHook }, { onLaunchpadClose }) => {
  addHook("step.begin", (context) => {
    window.addEventListener(
      "appcues:launchpad_close",
      () => {
        for (const { config, type } of actionsIn(onLaunchpadClose)) {
          void context.getAction(type)?.(config, context);
        }
      },
      { signal: context.signal }
    );
  });
};
