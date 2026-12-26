import { fieldsOf } from "@ownside/core/values";
import type { Value } from "@ownside/core/values";

import type { Affinity, Decision } from "./affinity.js";
import type { Decider } from "./decide.js";
import type { Experiments } from "./experiments.js";
import type { Frequency } from "./frequency.js";
import type { Generated } from "./generated.js";
import type { Lifecycle, Shown } from "./lifecycle.js";
import type { Masking } from "./masking.js";
import { createRound, orderCampaigns } from "./order.js";
import type { Parameters } from "./parameters.js";
import { element } from "./render.js";
import type { Rules } from "./rules.js";
import type { Runtime } from "./runtime.js";
import { touchPointsOf } from "./show.js";
import type { Chosen, Show } from "./show.js";
import type { Campaign, SmartObject } from "./site.js";
import type { Triggers } from "./triggers.js";
import { elementsFor, findElements, whenNear } from "./waiting.js";

const collectionName = "_dy_collection_inject";
const embeddedMark = "data-dy-embedded-object";
const actionTypes = new Set([3, 4, 5]);
export interface TagOptions {
  afterRenderCallback?: (() => void) | undefined;
  inline?: boolean | undefined;
  target?: HTMLElement | string | undefined;
  /** Read the target as a selector instead of an id. */
  useQuerySelector?: boolean | undefined;
}
interface Parts {
  affinity: Affinity;
  decider: Decider;
  experiments: Experiments;
  frequency: Frequency;
  generated: Generated;
  lifecycle: Lifecycle;
  masking: Masking;
  parameters: Parameters;
  rules: Rules;
  show: Show;
  triggers: Triggers;
}

/** The element of a tag that goes next to its target instead of into it. */
const createHolder = (settings: Value) => {
  const { class: className, type } = fieldsOf(
    settings || { class: "dy-auto-embedded-object" }
  );
  return element(type, String(className || ""));
};
const findTarget = ({ target, useQuerySelector }: TagOptions) => {
  if (target instanceof HTMLElement) {
    return target;
  }
  if (!target) {
    return null;
  }
  return useQuerySelector
    ? (elementsFor(target)[0] ?? null)
    : document.querySelector<HTMLElement>(`#${target}`);
};

const isSkipped = (id: string, name: string) =>
  new RegExp(`[?&]${name}=${id}(?:&|$)`, "iu").test(location.search);
const isInternal = (campaign: Campaign) => Boolean(campaign.internal);
/** Put a finished tag into its target, or next to it. */
const place = (
  target: HTMLElement | null,
  { embedOptions }: Campaign,
  isEmbedded: boolean,
  isControl: boolean
) => {
  const option = isEmbedded ? embedOptions?.replaceOption : undefined;
  const isBeside = option === "before" || option === "after";
  if (!target) {
    return null;
  }
  if (isBeside && isControl) {
    target.dataset.dyNoClick = "true";
    return target;
  }
  if (!option) {
    return target;
  }
  let holder = target;
  if (isBeside) {
    holder = createHolder(embedOptions?.container);
    target[option](holder);
  }
  holder.setAttribute(embeddedMark, "true");
  return holder;
};

/** Run campaigns: decide what a visitor sees and put it on the page. */
export const createCampaigns = (
  runtime: Runtime,
  {
    affinity,
    decider,
    experiments,
    frequency,
    generated,
    lifecycle,
    masking,
    parameters,
    rules,
    show,
    triggers,
  }: Parts
) => {
  const { consent, counters, data, enabled, hooks, hub, signal } = runtime;
  const campaigns = data.otags ?? {};
  const ordered = orderCampaigns(campaigns);
  const isMain = (id: string) => !campaigns[id]?.isTouchPoint;
  const isAction = (id: string) => campaigns[id]?.subType === "action";
  const isTag = (id: string) => {
    const campaign = campaigns[id];
    return (
      campaign?.subType === "tag" &&
      !campaign.isMuse &&
      campaign.embedOptions?.enabled === true
    );
  };
  const waitsForView =
    enabled("ABOVE_THE_FOLD") ||
    (enabled("SPA_FLOW") && !enabled("MANUAL_SPA_TRIGGER"));
  const newRound = (ids: string[]) =>
    createRound(campaigns, ids, () => triggers.checkAll());
  let round = newRound(ordered);

  const contentOf = async (
    campaign: string,
    object: SmartObject,
    shown: Shown[]
  ): Promise<Chosen> => {
    const variations = await Promise.all(
      shown.map(async ({ name }) => {
        const variation = object.variations[name];
        if (!variation) {
          throw new Error(`Campaign ${campaign} has no variation ${name}.`);
        }
        return await generated.fill(
          object,
          name,
          await generated.load(campaign, name, variation)
        );
      })
    );
    await parameters.prepare(variations);
    return { campaign, object, shown, variations };
  };
  const decide = async (id: string, campaign: Campaign) =>
    affinity.decide(id, await rules.matching(campaign.rules, Number(id)));
  const choose = (
    { answer, rule }: Decision,
    chooseUsual: (object: SmartObject) => Shown[]
  ) => {
    const shown = answer
      ? decider.affinity(rule.smartObject, answer)
      : chooseUsual(rule.smartObject);
    if (!shown.length) {
      throw new Error(
        `Experience ${rule.smartObject.id} did not choose a variation.`
      );
    }
    return shown;
  };

  const isRefused = (id: string, object: SmartObject) => {
    const popup = object.objectType === 3 || object.objectType === 4;
    if (!frequency.allows(object.id, Number(object.frequency))) {
      return true;
    }
    if (object.objectType === 3 && !round.overlay.free) {
      return true;
    }
    if (
      popup &&
      campaigns[id]?.showOnce &&
      counters.read(`closeAction_${id}`) !== null
    ) {
      return true;
    }
    return (
      consent.isOptedOut() &&
      actionTypes.has(object.objectType) &&
      !experiments.isInternal(String(object.experiment)) &&
      !(
        popup &&
        object.frequency === 0 &&
        enabled("ENABLE_OVERLAY_NOTIFICATION_WITH_NON_CONSENT")
      )
    );
  };
  const runTag = async (
    id: string,
    campaign: Campaign,
    options: TagOptions,
    isEmbedded: boolean
  ) => {
    const page = round;
    try {
      const decision = await decide(id, campaign);
      if (!decision) {
        throw new Error("No rule matches.");
      }
      const object = decision.rule.smartObject;
      page.finishTouchPoint(id, true);
      lifecycle.experienceSelected(id, object);
      const chosen = await contentOf(id, object, choose(decision, decider.tag));
      if (signal.aborted) {
        return;
      }
      const view = show.tag(
        chosen,
        options.inline ?? false,
        campaign.embedOptions
      );
      // The hooks of the page can withdraw consent.
      if (signal.aborted) {
        return;
      }
      const target = place(
        findTarget(options),
        campaign,
        isEmbedded,
        view.isControl
      );
      const insert = () => {
        if (target && !view.isControl) {
          target.replaceChildren(view.element);
          view.finish();
        }
        lifecycle.guard("afterVariationRendered", () =>
          options.afterRenderCallback?.()
        );
        if (signal.aborted) {
          return;
        }
        view.mark();
        if (view.isControl && target) {
          show.markControl(target, chosen);
        } else if (!view.element.isConnected) {
          hooks.onError?.("invalid selector", `campaign ${id}`);
        }
        masking.forget(campaign);
      };
      if (waitsForView && target) {
        whenNear([target], signal, insert);
      } else {
        insert();
      }
    } catch (error) {
      page.finishTouchPoint(id);
      masking.forget(campaign);
      if (!isEmbedded) {
        hooks.onError?.(`campaign ${id}`, String(error));
      }
    }
  };
  const startTag = (
    id: string,
    campaign: Campaign,
    options: TagOptions,
    isEmbedded: boolean
  ) => {
    lifecycle.beforeRun(id);
    triggers.wait(
      id,
      campaign,
      {
        events: Boolean(campaign.embedOptions?.enabled),
        internal: isInternal(campaign),
        page: round,
      },
      () => {
        void runTag(id, campaign, options, isEmbedded);
      }
    );
  };
  /** Whether a campaign may look for its place in the page. */
  const mayEmbed = async (id: string, campaign: Campaign) => {
    const page = round;
    const passes = await rules.passes(
      campaign.embedOptions?.conditions,
      Number(id)
    );
    if (passes) {
      masking.protect(campaign);
    } else {
      page.finishTouchPoint(id);
    }
    return passes;
  };
  const embedOne = async (
    id: string,
    campaign: Campaign,
    options: TagOptions
  ) => {
    const page = round;
    const embedOptions = campaign.embedOptions ?? { selector: "" };
    const { delay, inIframe, repeats } = embedOptions;
    const selector = options.target
      ? `#${CSS.escape(String(options.target))}`
      : embedOptions.selector;
    const found = await findElements(selector, {
      delay: delay || 50,
      repeats: repeats || 100,
      signal,
    });
    if (page !== round || signal.aborted) {
      return;
    }
    if (found.length) {
      startTag(
        id,
        campaign,
        {
          ...options,
          inline: options.inline ?? !inIframe,
          target: selector,
          useQuerySelector: true,
        },
        true
      );
    } else {
      masking.forget(campaign);
      page.finishTouchPoint(id);
    }
  };
  /** Campaigns look for their places in order, once all rules have answered. */
  const embed = async (ids: string[], options: TagOptions = {}) => {
    const page = round;
    const listed = ids
      .filter((id) => !isSkipped(id, "_dy_skip_embed"))
      .flatMap((id) => {
        const campaign = campaigns[id];
        return campaign ? [{ campaign, id }] : [];
      });
    const answers = await Promise.all(
      listed.map(({ campaign, id }) => mayEmbed(id, campaign))
    );
    if (page !== round || signal.aborted) {
      return;
    }
    for (const [index, { campaign, id }] of listed.entries()) {
      if (answers[index]) {
        void embedOne(id, campaign, options);
      }
    }
  };
  const startsTouchPoints = async (id: string, campaign: Campaign) => {
    const lists = fieldsOf(campaign.rules[0]?.touchPointRules);
    return await rules.passesAny(Object.values(lists), Number(id));
  };
  /** Content that is already here shows at once, before the next campaign. */
  const claimsOverlay = (id: string, object: SmartObject, shown: Shown[]) =>
    object.objectType === 3 &&
    round.overlay.owner === id &&
    !shown.some(({ name }) => generated.isLate(object.variations[name]));
  const actions = {
    async run(id: string, campaign: Campaign) {
      const page = round;
      try {
        if (campaign.isMultiTouch && !(await startsTouchPoints(id, campaign))) {
          page.finishMultiTouch();
          return;
        }
        const decision = await decide(id, campaign);
        const object = decision?.rule.smartObject;
        if (!decision || !object || isRefused(id, object)) {
          if (campaign.isMultiTouch) {
            page.finishMultiTouch();
          }
          page.finishTouchPoint(id);
          return;
        }
        lifecycle.experienceSelected(id, object);
        const shown = choose(decision, decider.one);
        page.finishTouchPoint(id, true);
        if (object.objectType === 3) {
          page.overlay.owner ??= id;
        }
        const isShownNow = claimsOverlay(id, object, shown);
        if (isShownNow) {
          page.overlay.free = false;
        }
        const chosen = await contentOf(id, object, shown);
        if (signal.aborted) {
          return;
        }
        if (object.objectType === 3 && !isShownNow) {
          if (!page.overlay.free || page.overlay.owner !== id) {
            return;
          }
          page.overlay.free = false;
        }
        if (campaign.isMultiTouch) {
          const touchPoints = touchPointsOf(chosen);
          page.finishMultiTouch(touchPoints);
          void embed(touchPoints.filter(isTag));
          actions.start(touchPoints.filter(isAction));
        }
        show.action(chosen);
        frequency.mark(object.id, Number(object.frequency));
      } catch (error) {
        if (page.overlay.owner === id) {
          page.overlay.free = true;
        }
        page.finishTouchPoint(id);
        hooks.onError?.(`campaign ${id}`, String(error));
      }
    },
    start(ids: string[]) {
      for (const id of ids) {
        const campaign = campaigns[id];
        if (
          campaign &&
          !isSkipped(id, "_dy_ssae") &&
          (campaign.name !== collectionName || enabled("LIVERAMP_COLL_INJECT"))
        ) {
          triggers.wait(
            id,
            campaign,
            { events: true, internal: isInternal(campaign), page: round },
            () => {
              void actions.run(id, campaign);
            }
          );
        }
      }
    },
  };
  const start = (ids: string[]) => {
    actions.start(ids.filter(isAction));
    void embed(ids.filter(isTag));
  };

  const findId = (name: number | string) => {
    const found = Object.keys(campaigns).find(
      (id) => campaigns[id]?.name === name
    );
    return found ?? String(name);
  };
  return {
    /** Choose the content of a campaign that shows itself, such as a chat. */
    async chooseContent(id: string): Promise<Chosen> {
      const campaign = campaigns[id];
      const [rule] = campaign
        ? await rules.matching(campaign.rules, Number(id))
        : [];
      if (!rule) {
        throw new Error("No matching experience");
      }
      const object = rule.smartObject;
      const shown = decider.one(object).slice(0, 1);
      if (!shown.length) {
        throw new Error(`Experience ${object.id} did not choose a variation.`);
      }
      return await contentOf(id, object, shown);
    },
    findId,
    /** The campaign that sets up the Shopping Muse chat. */
    museId: ordered.find((id) => campaigns[id]?.isMuse),
    /** Show one tag where the page asks for it. */
    showTag(name: number | string, options: TagOptions) {
      const id = findId(name);
      const campaign = campaigns[id];
      if (campaign?.subType !== "tag") {
        return false;
      }
      if (
        options.target &&
        !options.useQuerySelector &&
        campaign.embedOptions?.enabled
      ) {
        void embed([id], {
          ...options,
          inline: options.inline ?? false,
        });
      } else {
        startTag(id, campaign, options, false);
      }
      return true;
    },
    start() {
      triggers.start(ordered);
      start(ordered.filter(isMain));
      hub.on("dy-pageview", () => {
        const ids = ordered.filter((id) => campaigns[id]?.isSPACompat);
        triggers.restart();
        round = newRound(ids);
        start(ids.filter(isMain));
      });
    },
  };
};
export type Campaigns = ReturnType<typeof createCampaigns>;
