import { later } from "@ownside/core/client";
import type { Fields, Value } from "@ownside/core/values";
import { fieldsOf, listOf } from "@ownside/core/values";

import type { Context } from "./context.js";
import { errorOf } from "./context.js";
import { targetOf } from "./element-facts.js";
import { createFormValidation } from "./form-validation.js";
import { createFrames } from "./frames.js";
import type { ActionHandler } from "./guide-actions.js";
import { createGuideActions } from "./guide-actions.js";
import { createGuideActivation } from "./guide-activation.js";
import { describeActivity, splits, withResult } from "./guide-activity.js";
import { createAutomation } from "./guide-automation.js";
import { buildBackdrop } from "./guide-backdrop.js";
import type { GuideBadges } from "./guide-badges.js";
import { createGuideBadges } from "./guide-badges.js";
import { addBranding } from "./guide-branding.js";
import { createGuideCache } from "./guide-cache.js";
import { createGuideContent } from "./guide-content.js";
import { createGuideDeck } from "./guide-deck.js";
import type { GuideDeck } from "./guide-deck.js";
import { createGuideEvents } from "./guide-events.js";
import { createGuideHandles } from "./guide-handles.js";
import type { GuideLoop } from "./guide-loop.js";
import { createGuideLoop } from "./guide-loop.js";
import { createGuideMarkdown } from "./guide-markdown.js";
import {
  findNode,
  isAnnouncement,
  isWhatsNew,
  readGuides,
  verticalPlace,
} from "./guide-model.js";
import type { GuideAction } from "./guide-nodes.js";
import { createNodeBuilder } from "./guide-nodes.js";
import { allowsDevice } from "./guide-places.js";
import type { GuideRequest } from "./guide-request.js";
import { createGuideRequest } from "./guide-request.js";
import type { GuideScript, PendoPage } from "./guide-scripts.js";
import { runGuideScripts } from "./guide-scripts.js";
import { createGuideState, throttleNames } from "./guide-state.js";
import { setStyles } from "./guide-styles.js";
import type { ListSource } from "./guide-templates.js";
import { createTemplates } from "./guide-templates.js";
import { createGuideTimeouts } from "./guide-timeouts.js";
import { isControlled, isOutsideDates, wasSeen } from "./guide-timing.js";
import type { Guide, GuideList, Step, StepView } from "./guide-types.js";
import { isGuideShown, isResourceCenter, isShown } from "./guide-types.js";
import { createGuideValidation } from "./guide-validation.js";
import { createStepView } from "./guide-view.js";
import type { HelpProvider } from "./help-providers.js";
import type { PageEvents } from "./page-events.js";
import { at, textAt } from "./paths.js";
import type { ResourceCenter } from "./resource-center.js";
import { createResourceCenter } from "./resource-center.js";
import { findOne } from "./selectors.js";
import { createTextRules } from "./text-rules.js";
import { watchVocPortal } from "./voc-portal.js";

const resizeRest = 50;
const usualThrottling: Fields = {};
export interface GuidesOptions {
  context: Context;
  pageEvents: PageEvents;
  helpProviders?: HelpProvider[] | undefined;
  /** Another frame joined, or it told something that is not about guides. */
  onPeer: (name: string, message?: Fields, isSameApp?: boolean) => void;
  /** What scripts of the page get as `pendo`. */
  page?: (() => PendoPage | undefined) | undefined;
}
const focus = (element: Element | undefined) => {
  const inner = element?.querySelector("input") ?? element;
  if (inner instanceof HTMLElement) {
    inner.focus();
  }
};
const trigger = (item: Guide | undefined) =>
  item && findOne(textAt(item.attributes, "activation.selector"));
/** Ask for guides, show them and report what the visitor does with them. */
export const createGuides = ({
  context,
  helpProviders = [],
  onPeer,
  page,
  pageEvents,
}: GuidesOptions) => {
  const { address, config, consent, hub, report, signal } = context;
  /** A set `guides.disabled` wins over what `setDisabled` was told. */
  const isDisabled = () =>
    config.flag("guides.disabled") || !consent.allowsGuides();
  /** Consent tiers and the page both write the older option, as in the original. */
  const setDisabled = (disabled: boolean) =>
    config.setPageField("disableGuides", disabled);
  let isDelayed = config.flag("guides.delay");
  let all: Guide[] = [];
  let answer: Fields = usualThrottling;
  let shownFor: string | undefined;
  const advancing = new WeakSet<Event>();
  const shownAt = new WeakMap<Step, number>();
  /** Clicks on elements that check the page before they act. */
  const undecided: { props: Fields; step: Step }[] = [];
  const targets = new Map<Step, AbortController>();
  /** Guides that show their first step again until the visitor has seen it. */
  const restarting = new Set<string>();
  const restart = () => {
    for (const { attributes, id } of all) {
      if (attributes.restartOnReload) {
        restarting.add(id);
      }
    }
  };
  const guides: GuideList = {
    all: () => all,
    find: (id) => (id ? all.find((guide) => guide.id === id) : undefined),
  };
  const findStep = (guideId: string, stepId: string) =>
    guides.find(guideId)?.steps.find(({ id }) => id === stepId);
  // The parts below need each other. None of them runs before all of them exist.
  interface Parts {
    actions: ReturnType<typeof createGuideActions>;
    badges: GuideBadges;
    center: ResourceCenter;
    deck: GuideDeck;
    loop: GuideLoop;
    request: GuideRequest;
  }
  const parts: Partial<Parts> = {};
  const part = <Name extends keyof Parts>(name: Name): Parts[Name] => {
    const found = parts[name];
    if (!found) {
      throw new Error(`The ${name} of guides are not ready`);
    }
    return found;
  };
  const own = () => all.filter(({ isFrameProxy }) => !isFrameProxy);
  const frames = createFrames(context, {
    hideGuides(ids) {
      if (ids.length === 0) {
        part("deck").hideAll();
      }
      for (const guide of ids.map((id) => guides.find(id))) {
        if (guide) {
          part("deck").hideGuide(guide);
        }
      }
    },
    hideStep(guideId, stepId) {
      const step = findStep(guideId, stepId);
      if (step) {
        part("deck").hide(step);
      }
    },
    onGuides(found) {
      const known = own();
      const ids = new Set(known.map(({ id }) => id));
      const others = readGuides(found.filter(({ id }) => !ids.has(String(id))));
      for (const guide of others) {
        guide.isFrameProxy = true;
      }
      all = [...known, ...others];
      if (frames.hasGuides() && known.length === 0 && parts.loop) {
        parts.loop.round();
      }
    },
    onJoined: () => onPeer("joined"),
    // oxlint-disable-next-line no-use-before-define -- These functions call each other after setup.
    onLastStep: (seen) => state.receiveOther(seen),
    onMessage: onPeer,
    onShown() {
      for (const step of all.flatMap(({ steps }) => steps)) {
        step.isShownElsewhere =
          !isAnnouncement(step.guide) &&
          !isWhatsNew(step.guide) &&
          frames.isShownElsewhere(step);
      }
    },
    onThrottle: (times) => {
      for (const name of throttleNames) {
        if (times[name] !== undefined) {
          // oxlint-disable-next-line no-use-before-define -- These functions call each other after setup.
          state.markThrottle(name, Number(times[name]));
        }
      }
    },
    async showStep(guideId, stepId, reason) {
      const step = findStep(guideId, stepId);
      return step !== undefined && (await part("deck").showLocal(step, reason));
    },
  });
  const { isLeader } = frames;
  const events = createGuideEvents(context);
  const texts = createTextRules(config, consent);
  /** The words of a button, when the settings allow all texts. */
  const labelOf = (id: Value) =>
    texts.allowsAll()
      ? all
          .flatMap(({ steps }) => steps)
          .filter((step) => isShown(step) && step.content)
          .map(
            ({ content: nodes }) =>
              nodes &&
              findNode(nodes, (node) => textAt(node, "props.id") === id)
          )
          .find(Boolean)?.content
      : undefined;
  const cache = createGuideCache(context);
  const content = createGuideContent(context);
  events.useLabels(labelOf);
  const lists = (): ListSource => part("center").lists;
  const build = createNodeBuilder({
    config,
    expand: createTemplates({
      hasContent: (module) => lists().hasContent(module),
      hasSeen: (guide) => lists().hasSeen(guide),
      home: () => lists().home(),
      look: () => lists().look(),
      offer: (id) => lists().offer(id),
      unseen: (name) => lists().unseen(name),
    }),
    nameOf: (id) => guides.find(id)?.name,
    onAction: (step, action: GuideAction, event) => {
      hub.trigger("guideAction", { action, event, step });
      part("actions").run(step, action);
    },
    onBackdrop: (step, node) => buildBackdrop(step, node, config),
  });
  const state = createGuideState({
    context,
    guides,
    onOtherTab: () => {
      part("loop").stop();
      part("deck").hideAll();
    },
    onReturn: (isStale) => {
      if (isStale) {
        part("request").askLater(true);
      } else {
        part("deck").hideAll();
        part("loop").round();
      }
    },
    onStep(step) {
      cache.update(step);
      frames.recorded(step);
    },
    onStored: (step) => cache.update(step),
  });
  const timeouts = createGuideTimeouts({
    context,
    deck: () => part("deck"),
    events,
  });
  /** Guides of a training show who made them. */
  const addWatermark = (step: Step, { container }: StepView) => {
    const { attributes, data, isTraining } = step.guide;
    if (!isTraining || attributes.embedConfig) {
      return;
    }
    const wanted = data.targetAccount ?? data.appId;
    const owner = data.targetAccount ? "targetAccount" : "appId";
    const mark = all.find(
      (guide) => guide.attributes.isWatermark && guide.data[owner] === wanted
    )?.steps[0];
    if (mark?.content) {
      const isAbove = verticalPlace(step) === "Bottom Aligned";
      const { element } = build(mark.content, mark, container.getRootNode());
      setStyles(element, {
        bottom: isAbove ? "100%" : "auto",
        left: "auto",
        position: "absolute",
        right: "0",
        top: isAbove ? "auto" : "100%",
      });
      container.append(element);
    }
  };
  const draw = (step: Step) => {
    const center = part("center");
    if (step.guide.isResourceCenterHome && center.opensNative()) {
      return;
    }
    const nodes = center.entry(step);
    const view = createStepView(step, {
      build,
      content: nodes,
      context,
      onEscape: (shown) => {
        const closes =
          shown.content &&
          findNode(shown.content, (node) =>
            listOf(node.actions).some(
              (action) => fieldsOf(action).action === "dismissGuide"
            )
          );
        if (closes) {
          if (isResourceCenter(shown.guide)) {
            center.dismiss();
          } else {
            part("deck").dismiss(shown);
          }
        }
      },
      onMounted: addWatermark,
    });
    if (view) {
      step.view = view;
      center.onDrawn(step);
    }
    return view;
  };
  /** Using the target of a step can move the guide on. */
  const followTarget = (step: Step) => {
    const { target } = step;
    const listening = new AbortController();
    targets.set(step, listening);
    if (!target || !textAt(step.data, "elementPathRule")) {
      return;
    }
    const actions = fieldsOf(step.attributes.advanceActions);
    const type = actions.elementHover
      ? "mouseover"
      : actions.elementClick && "click";
    if (type) {
      target.addEventListener(
        type,
        (event) => {
          advancing.add(event);
          part("deck").advance(step);
        },
        { capture: true, signal: AbortSignal.any([signal, listening.signal]) }
      );
    }
  };
  /** Give the focus back to what opened a guide. */
  const returnFocus = ({ guide }: Step) => {
    const [first] = guide.steps;
    if (
      guide.attributes.type !== "building-block" ||
      !(first?.attributes.isAutoFocus || guide.isResourceCenterHome)
    ) {
      return;
    }
    const badges = part("badges");
    const reason = first?.progress.seenReason;
    if (reason === "badge" && guide.launch.has("badge")) {
      focus(badges.of(guide)?.element);
    } else if (reason === "dom" && guide.launch.has("dom")) {
      focus(trigger(guide));
    } else if (reason === "launcher") {
      const home = lists().home();
      focus(badges.of(home)?.element ?? trigger(home));
    }
  };
  parts.deck = createGuideDeck({
    badgeOf: (step) => parts.badges?.of(step.guide)?.element,
    content,
    context,
    draw,
    events,
    frames,
    guides,
    onAnswered: timeouts.stop,
    onAttempt: timeouts.start,
    onChange: () => part("loop").round(),
    onClosed: returnFocus,
    onHidden: (step) => {
      targets.get(step)?.abort();
      targets.delete(step);
      parts.center?.onHidden(step);
      parts.badges?.of(step.guide)?.update(false);
    },
    onShown: (step) => {
      timeouts.stop();
      shownAt.set(step, Date.now());
      followTarget(step);
      parts.badges?.of(step.guide)?.update(true);
      frames.shown(step);
    },
    pageAddress: () => String(answer.normalizedUrl ?? address.normalized()),
    startsOver: ({ id }) => restarting.has(id),
    state,
    validation: {
      // oxlint-disable-next-line no-use-before-define -- These functions call each other after setup.
      accepts: (guide) => validation.accepts(guide),
      // oxlint-disable-next-line no-use-before-define -- These functions call each other after setup.
      check: (guide) => validation.check(guide),
    },
  });
  const { deck } = parts;
  const handles = createGuideHandles({
    badges: () => part("badges"),
    content,
    deck: () => deck,
  });
  const validation = createGuideValidation(pageEvents, handles.guide);
  parts.badges = createGuideBadges({
    build,
    context,
    findTarget: deck.findTarget,
    isEligible: (guide) => {
      const [first] = guide.steps;
      if (
        !first ||
        guide.isFrameProxy ||
        !allowsDevice(guide) ||
        !guide.launch.has("badge") ||
        isOutsideDates(guide) ||
        (at(guide.attributes, "badge.isOnlyShowOnce") && wasSeen(first))
      ) {
        return false;
      }
      if (guide.isResourceCenterHome) {
        return (
          deck.showsOnPage(first) &&
          part("center").allowsBadge() &&
          frames.allowsBadge()
        );
      }
      if (guide.control) {
        if (!isControlled(first)) {
          deck.markControlled(first, "control");
        }
        return false;
      }
      return deck.showsOnPage(first);
    },
    onClose: (step) => deck.dismiss(step),
    onOpen: (step) => deck.show(step.guide, "badge", step),
    onPress: (guide) => {
      if (!isGuideShown(guide)) {
        deck.show(guide, "badge");
      } else if (guide.isResourceCenterHome) {
        part("center").dismiss();
      } else {
        const shown = guide.steps.find(({ view }) => view);
        if (shown) {
          deck.dismiss(shown);
        }
      }
    },
  });
  const { badges } = parts;
  parts.center = createResourceCenter({
    badges: () => badges,
    build,
    content,
    context,
    deck: () => deck,
    events,
    guides,
    isLeader,
    last: () => state.last(),
    providers: helpProviders,
    validate: (guide) => validation.check(guide),
  });
  const { center } = parts;
  parts.actions = createGuideActions({
    center,
    context,
    deck,
    events,
    guides,
    onSplit(elementId, result) {
      const index = undecided.findIndex(
        ({ props }) => props.ui_element_id === elementId
      );
      const [held] = index === -1 ? [] : undecided.splice(index, 1);
      if (held) {
        events.activity(held.step, withResult(held.props, result));
      }
    },
    shownAt: (step) => shownAt.get(step) ?? 0,
  });
  const { actions } = parts;
  actions.add("automation", createAutomation(context));
  const activation = createGuideActivation({
    context,
    isHandled: (event) => advancing.has(event),
    onActivate: (guide) => {
      const [first] = guide.steps;
      if (guide.isResourceCenterHome && isGuideShown(guide)) {
        center.dismiss();
        return true;
      }
      return (
        isGuideShown(guide) ||
        (first !== undefined && deck.canShow(first) && deck.show(guide, "dom"))
      );
    },
    showsOnPage: ({ steps: [first] }) =>
      first !== undefined && deck.showsOnPage(first),
  });
  const forms = createFormValidation({ context, deck, guides });
  const shareGuides = () =>
    frames.changeGuides(
      own(),
      (guide) => ({
        center: deck.canList(guide),
        launcher: deck.canList(guide),
      }),
      answer.autoOrdering
    );
  let listed: string | undefined;
  /** The leader needs to know when the guides that lists offer changed. */
  const shareListed = () => {
    const seen = JSON.stringify(
      own()
        .filter((guide) => deck.canList(guide))
        .map((guide) => [
          guide.id,
          isWhatsNew(guide)
            ? []
            : guide.steps.map(({ progress }) => progress.seenState ?? null),
        ])
    );
    if (seen !== listed) {
      listed = seen;
      shareGuides();
    }
  };
  parts.loop = createGuideLoop({
    activation,
    answer: () => answer,
    badges,
    center,
    content,
    context,
    deck,
    forms,
    guides,
    isActive: () => !isDisabled() && !isDelayed && !parts.request?.isLoading(),
    isLeader,
    onRound() {
      frames.checkVisibility();
      if (frames.isFollower()) {
        shareListed();
      }
    },
    order: () => frames.ordering(answer.autoOrdering),
    state,
  });
  const { loop } = parts;
  /** Close everything and wait for the next answer. */
  const close = () => {
    loop.stop();
    timeouts.stop();
    deck.hideAll();
    badges.removeAll();
    activation.stopAll();
    context.events.flushLater();
  };
  /** Show again what was open before the server answered anew. */
  const resume = (before: Map<string, string | undefined>, id: string) => {
    const guide = guides.find(id);
    if (guide && !guide.attributes.doNotResume) {
      for (const step of guide.steps) {
        const { seenState } = step.progress;
        if (before.has(step.id) && (!seenState || seenState === "active")) {
          deck.showStep(step, before.get(step.id) ?? "auto");
        }
      }
    }
  };
  const receive = async (received: Fields, visitorId: string) => {
    const open = all.find(
      (guide) => !guide.data.isTopLevel && guide.steps.some(({ view }) => view)
    );
    const before = new Map(
      (open?.steps ?? [])
        .filter(({ view }) => view)
        .map(({ id, progress }) => [id, progress.seenReason] as const)
    );
    const isSame = shownFor === visitorId;
    shownFor = visitorId;
    hub.trigger("deliverablesLoaded", null);
    close();
    // A listener can end consent.
    if (signal.aborted) {
      return;
    }
    if (!received.lastGuideStepSeen) {
      throw new Error(
        "The answer does not say which step the visitor saw last"
      );
    }
    answer = received;
    all = readGuides(received.guides);
    forms.receive();
    restart();
    state.receiveThrottles(received);
    state.receive(fieldsOf(received.lastGuideStepSeen));
    shareGuides();
    await center.receive();
    await Promise.all(
      own()
        .filter(({ attributes }) => attributes.isWatermark)
        .flatMap(({ steps: [first] }) => (first ? [content.fetch(first)] : []))
    );
    if (signal.aborted || answer !== received) {
      return;
    }
    if (open && isSame) {
      resume(before, open.id);
    }
    hub.trigger("guidesLoaded", { guides: all });
    loop.round();
  };
  const fail = () => {
    close();
    hub.trigger("guidesFailed", null);
  };
  const accept = async (received: Fields, visitorId: string) => {
    try {
      await receive(received, visitorId);
    } catch (error) {
      report("Pendo could not read the guides", errorOf(error));
      fail();
    }
  };
  /** Without permission for guides, not even the page can load them. */
  const isAllowed = () => consent.allowsIdentity() && consent.allowsGuides();
  const request = createGuideRequest({
    cache,
    context,
    // As in the original, the page can load guides that it turned off. They do not show.
    isActive: (isForced) => isAllowed() && (isForced || !isDisabled()),
    onAnswer: (received, visitorId) => {
      void accept(received, visitorId);
    },
    onFailure: fail,
  });
  parts.request = request;
  runGuideScripts({
    context,
    handles,
    page,
    scripts: [
      // SAFETY: The options describe these scripts, and each is checked before it runs.
      ...(config.records("guides.globalScripts") as GuideScript[]),
      ...createGuideMarkdown({ actions, context, deck, events, handles }),
    ],
  });
  events.useSeenStates(cache.seenStates);
  addBranding(context, guides.find);
  watchVocPortal({
    activeGuide: () => {
      const shown = all.find((guide) => isGuideShown(guide));
      return (shown?.isResourceCenterModule ? lists().home() : shown)?.id;
    },
    activeModule: () => center.active()?.id,
    context,
  });

  const ask = (force = false) => {
    if (!isDisabled()) {
      request.askLater(force);
    }
  };
  hub.on("urlChanged", restart);
  hub.on("guideEvent", ({ props, type }) => {
    if (type === "guideSeen") {
      restarting.delete(String(props.guide_id));
    }
  });
  hub.on("urlChanged", () => ask());
  hub.on("identify", () => ask());
  hub.on("metadata", ({ storeChanged }) => {
    if (storeChanged && !config.flag("blockWebSDKMetadata")) {
      ask();
    }
  });
  hub.on("consentChanged", ({ state: tiers }) => {
    if (!tiers) {
      return;
    }
    setDisabled(!tiers.guides);
    if (tiers.guides && tiers.identity) {
      ask(true);
      return;
    }
    request.reset();
    close();
    if (!tiers.guides) {
      state.clear();
    }
    if (!tiers.identity) {
      all = [];
    }
  });
  if (!consent.allowsGuides()) {
    state.clear();
  }
  let cancelResize: (() => void) | undefined;
  addEventListener(
    "resize",
    () => {
      cancelResize?.();
      const timer = setTimeout(() => {
        const field = document.activeElement;
        for (const { view } of all.flatMap(({ steps }) => steps)) {
          const isTyping =
            field?.matches("input, textarea") && view?.base.contains(field);
          if (view && !isTyping) {
            view.redraw();
          }
        }
      }, resizeRest);
      cancelResize = () => clearTimeout(timer);
    },
    { signal }
  );
  document.addEventListener(
    "click",
    (event) => {
      const source = targetOf(event);
      const element =
        source instanceof Element ? source : source?.parentElement;
      if (element?.closest("#pendo-resource-center-container")) {
        center.onClick(element);
        return;
      }
      const announced = element?.closest<HTMLElement>(
        "[data-pendo-announcement-guide-id]"
      )?.dataset.pendoAnnouncementGuideId;
      const step = element
        ? (guides.find(announced)?.steps[0] ??
          all
            .flatMap(({ steps }) => steps)
            .find(({ view }) => view?.container.contains(element)))
        : undefined;
      const props =
        element && step ? describeActivity(step, element, address) : undefined;
      if (step && props && splits(props)) {
        undecided.push({ props, step });
      } else if (step && props) {
        events.activity(step, props);
      }
    },
    { capture: true, signal }
  );
  for (const type of ["turbo:load", "turbolinks:load"]) {
    document.addEventListener(type, () => ask(true), { signal });
  }
  signal.addEventListener(
    "abort",
    () => {
      cancelResize?.();
      deck.hideAll();
      activation.stopAll();
    },
    { once: true }
  );
  ask();
  return {
    actions,
    /** The address that the rules of steps are checked against. */
    address: () => String(answer.normalizedUrl ?? address.normalized()),
    after: (delay: number, task: () => void) => later(signal, delay, task),
    badges,
    center,
    deck,
    disable: setDisabled,
    events,
    /** What the server wants to know about clicks on some features. */
    features: () => answer.features,
    frames,
    guides,
    handles,
    isDelayed: () => isDelayed,
    isDisabled,
    /** Load the guides again, whatever was asked before. */
    async load() {
      const { promise, reject, resolve } = Promise.withResolvers<null>();
      const fails = () => reject(new Error("Pendo did not load the guides"));
      const stops = [
        hub.on("guidesLoaded", () => resolve(null)),
        hub.on("guidesFailed", fails),
        hub.on("consentChanged", () => {
          if (!isAllowed()) {
            fails();
          }
        }),
      ];
      if (signal.aborted) {
        fails();
      }
      signal.addEventListener("abort", fails, { once: true });
      request.askLater(true, fails);
      try {
        await promise;
      } finally {
        for (const stop of stops) {
          stop();
        }
        signal.removeEventListener("abort", fails);
      }
    },
    /** The address that the server matched the guides with. */
    matchedAddress: () => answer.normalizedUrl,
    onAction: (name: string, handler: ActionHandler) =>
      actions.add(name, handler),
    showGuide(id: Value, reason = "api") {
      const guide = all.find((item) => item.id === id);
      return guide ? deck.show(guide, reason) : false;
    },
    start() {
      isDelayed = false;
      loop.round();
    },
    state,
    stop() {
      isDelayed ||= !isDisabled();
      close();
    },
  };
};
export type Guides = ReturnType<typeof createGuides>;
