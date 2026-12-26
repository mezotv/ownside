import { every, later } from "@ownside/core/client";
import type { Fields, Value } from "@ownside/core/values";
import { listOf, textOf } from "@ownside/core/values";

import { watchAnnouncements } from "./announcements.js";
import type { Context } from "./context.js";
import { errorOf } from "./context.js";
import { activationSelector } from "./guide-activation.js";
import { describeCenterClick } from "./guide-activity.js";
import type { GuideBadges } from "./guide-badges.js";
import type { GuideContent } from "./guide-content.js";
import type { GuideDeck } from "./guide-deck.js";
import type { GuideEvents } from "./guide-events.js";
import type { NodeBuilder } from "./guide-nodes.js";
import { fitContent, growRows, layOutRows } from "./guide-rows.js";
import type { ListSource } from "./guide-templates.js";
import { withItemSelectors, withoutMirror } from "./guide-templates.js";
import { continues, isControlled, wasSeen } from "./guide-timing.js";
import type {
  Guide,
  GuideList,
  LastStep,
  Step,
  StepView,
} from "./guide-types.js";
import { isGuideShown } from "./guide-types.js";
import type { HelpProvider } from "./help-providers.js";
import { createHelpProviders, isNativeProvider } from "./help-providers.js";
import { leadingInteger, leadingNumber } from "./lengths.js";
import { bubbleHost, createNotificationBubble } from "./notification-bubble.js";
import { fieldsAt, textAt } from "./paths.js";
import { innerViewport, viewport } from "./visibility.js";

const slide = 200;
const homeMark = '[id^="pendo-g-"]';
const providerTypes = new Set(["chat", "helpcenter"]);
const settingsOf = (guide: Guide) =>
  fieldsAt(guide.attributes, "resourceCenter");
const kindOf = (guide: Guide) => textOf(settingsOf(guide).moduleId);
const providerOf = (guide: Guide | undefined) =>
  guide && textOf(settingsOf(guide).integrationProvider);
const whole = (text: string | undefined) => leadingInteger(text ?? "") || 0;
const sandbox =
  "allow-forms allow-modals allow-pointer-lock allow-popups allow-popups-to-escape-sandbox allow-scripts allow-same-origin allow-top-navigation";
const ignore = () => {
  // The vendor places its own window.
};
/** A chat of another vendor is open, but its window is not part of the center. */
const outsideView = (): StepView => {
  const element = document.createElement("div");
  return {
    base: element,
    container: element,
    fit: ignore,
    place: ignore,
    redraw: ignore,
    remove: ignore,
  };
};
const px = (size: number) => `${size}px`;

interface ResourceCenterOptions {
  badges: () => GuideBadges;
  build: NodeBuilder;
  content: GuideContent;
  context: Context;
  deck: () => GuideDeck;
  events: GuideEvents;
  guides: GuideList;
  /** Frames inside the page do not show the badge of the center. */
  isLeader: () => boolean;
  /** What the visitor did last with any guide. */
  last: () => LastStep | undefined;
  providers: HelpProvider[];
  /** False when the page refuses a guide. */
  validate: (guide: Guide) => Promise<boolean>;
}
const isNative = (guide: Guide | undefined) =>
  isNativeProvider(providerOf(guide));
const hasSeen = (guide: Guide) => {
  const [first] = guide.steps;
  return (
    first !== undefined &&
    (wasSeen(first) || first.progress.seenState === "active")
  );
};
const sizes = (found: Element | null, names: string[]) => {
  const style = found ? getComputedStyle(found) : undefined;
  let sum = 0;
  for (const name of names) {
    sum += whole(style?.getPropertyValue(name));
  }
  return sum;
};
/** Keep the center inside the window. */
const fit = (container: HTMLElement, inner: HTMLElement) => {
  const { width } = innerViewport();
  container.style.maxWidth = "none";
  inner.style.maxWidth = "none";
  const { left, right } = container.getBoundingClientRect();
  const over = Math.max(0, -left) + Math.max(0, right - width);
  if (over > 0) {
    const most = px(
      Math.trunc(leadingNumber(getComputedStyle(container).width)) - over - 10
    );
    container.style.maxWidth = most;
    inner.style.maxWidth = most;
  }
  const buttons = inner.querySelectorAll<HTMLElement>(
    'button[id^="pendo-a11y-list-item-button-block"]'
  );
  const taken =
    sizes(inner.querySelector("ol._pendo-text-list-ordered"), [
      "padding-left",
      "padding-right",
    ]) +
    sizes(
      inner.querySelector('[id^="pendo-onboarding-guide-progress-circle"]'),
      ["width", "margin-left", "margin-right"]
    );
  const room = Math.trunc(leadingNumber(getComputedStyle(inner).width));
  for (const button of buttons) {
    button.style.maxWidth = "none";
    const own = room - taken - sizes(button, ["padding-left", "padding-right"]);
    if (own <= whole(getComputedStyle(button).width)) {
      button.style.maxWidth = px(own);
    }
  }
};
const focusEntry = (inner: HTMLElement, before: string | null) => {
  const entry =
    inner.dataset.layout === "HomeViewModule"
      ? before &&
        document.querySelector<HTMLElement>(
          `[data-pendo-module-guide-id="${CSS.escape(before)}"] button[id^="pendo-right-caret-"]`
        )
      : inner.querySelector<HTMLElement>(
          '[id="pendo-resource-center-module-title-container"] button[id^="pendo-left-caret-"]'
        );
  if (entry) {
    entry.focus();
  }
};
const innerOf = (built: HTMLElement) =>
  built.querySelector<HTMLElement>(homeMark) ?? built;
const darken = (inner: HTMLElement) => {
  const box = inner.querySelector<HTMLElement>("#pendo-guide-container");
  if (box) {
    box.dataset.pendoDarkMode = "";
  }
};
/** How far beside the center a view starts, or zero when it does not slide. */
const distanceOf = (container: HTMLElement, direction: string | undefined) => {
  if (direction === "left") {
    return container.offsetWidth;
  }
  return direction === "right" ? -container.offsetWidth : 0;
};
/** Put a view before the element that ends the focus order of the center. */
const insertView = (container: HTMLElement, inner: HTMLElement) => {
  const end = container.querySelector('[id^="pendo-end-focus-bumper-"]');
  if (end) {
    end.before(inner);
  } else {
    container.append(inner);
  }
};
const addChat = (inner: HTMLElement, provider: HelpProvider | undefined) => {
  const holder = inner.querySelector(
    "._pendo-resource-center-integration-module-code-container"
  );
  if (!holder || !provider?.url) {
    return;
  }
  const chat = document.createElement("iframe");
  chat.setAttribute("sandbox", sandbox);
  chat.src = provider.url;
  chat.id = `_pendo-launcher-ext-frame-${provider.name}_`;
  Object.assign(chat.style, {
    border: "none",
    display: "block",
    height: "100%",
    width: "100%",
  });
  holder.append(chat);
};
/** In a list of announcements, only the announcements have rows that Pendo lays out. */
const layOutNews = (
  guides: Guide[],
  inner: HTMLElement,
  usesFlexbox: boolean
) => {
  for (const guide of guides) {
    const id = CSS.escape(`pendo-g-${guide.steps[0]?.id ?? guide.id}`);
    const news = inner.querySelector<HTMLElement>(`#${id}`);
    if (news) {
      fitContent(news);
      layOutRows(news, usesFlexbox);
    }
  }
};
/** The home of a resource center, the modules in it and what each can show now. */
export const createResourceCenter = ({
  badges,
  build,
  content,
  context,
  deck,
  events,
  guides,
  isLeader,
  last,
  providers,
  validate,
}: ResourceCenterOptions) => {
  const { config, report, signal } = context;
  const bubble = createNotificationBubble(config);
  const counts = new Map<string, number>();
  /** Guides that no list can offer at the moment. */
  const refused = new Set<string>();
  let home: Guide | undefined;
  let modules: Guide[] = [];
  let active: Guide | undefined;
  let lead: Guide | undefined;
  let withContent = new Set<Guide>();
  let shownModules = "";
  let shownGuides = "";
  let hidesBadge = true;
  let isEmpty = false;
  /** A chat that was open on the page before this one. */
  let resuming: Guide | undefined;
  let sliding: (() => void) | undefined;
  const step = () => home?.steps[0];
  const element = () => step()?.view?.base;
  const providerFor = (guide: Guide) => {
    const { integrationName, integrationProvider } = settingsOf(guide);
    return providers.find(
      ({ name, provider }) =>
        name === integrationName && provider === integrationProvider
    );
  };
  const childrenOf = (module: Guide) =>
    listOf(settingsOf(module).children).flatMap((id) => {
      const guide = guides.find(textOf(id));
      return guide ? [guide] : [];
    });
  const look = (): Fields | undefined => {
    const own = home?.attributes.notificationBubble;
    if (!home || !own) {
      return;
    }
    const base = fieldsAt(home.attributes, "notificationBubble");
    const dark = step()?.isDark
      ? fieldsAt(home.attributes, "darkMode.notificationBubble")
      : {};
    return {
      ...base,
      ...(dark["background-color"]
        ? { "background-color": dark["background-color"] }
        : undefined),
      ...(dark.color ? { color: dark.color } : undefined),
    };
  };
  const markControlled = (guide: Guide) => {
    const [first] = guide.steps;
    if (first && guide.control && !isControlled(first)) {
      deck().markControlled(first, "control");
    }
  };
  /** Work out what a module can offer. Returns the guides that it offers. */
  const offers = (module: Guide) =>
    childrenOf(module).filter((guide) => {
      const isOffered = deck().canList(guide);
      if (isOffered) {
        refused.delete(guide.id);
      } else {
        refused.add(guide.id);
      }
      return isOffered;
    });
  const holds = (module: Guide) => {
    switch (kindOf(module)) {
      case "IframeModule":
      case "SandboxModule": {
        return true;
      }
      case "IntegrationModule": {
        const provider = providerFor(module);
        return (
          provider !== undefined &&
          (!isNativeProvider(provider.provider) ||
            // oxlint-disable-next-line no-use-before-define -- These functions call each other after setup.
            help.isLoaded(provider.provider))
        );
      }
      default: {
        return offers(module).length > 0;
      }
    }
  };
  const total = () => {
    let sum = 0;
    for (const count of counts.values()) {
      sum += count;
    }
    return sum;
  };
  const updateBubbles = () => {
    const style = look();
    if (!home || !style) {
      return;
    }
    const all = total();
    for (const [name, count] of counts) {
      const own = element()
        ?.querySelector(`[data-pendo-notification-id="${CSS.escape(name)}"]`)
        ?.querySelector<HTMLElement>("._pendo-home-view-bubble");
      if (own?.firstElementChild) {
        own.firstElementChild.textContent = count > 0 ? String(count) : "";
        own.style.display = count > 0 ? "block" : "none";
      }
    }
    if (all <= 0) {
      bubble.remove();
      return;
    }
    const isBadge = home.launchMethod === "badge";
    const badge = badges().of(home)?.element;
    const host = isBadge
      ? badge
      : bubbleHost(
          home.launchMethod === "dom" ? activationSelector(home) : undefined
        );
    if (host) {
      bubble.show(host, style, all, {
        isBadge,
        isMirrored:
          Object.hasOwn(host.dataset, "localizationDirection") &&
          !fieldsAt(home.attributes, "badge").ignoreRTL,
      });
    }
  };
  const count = (name: string, value: number) => {
    if (counts.has(name) && counts.get(name) !== value) {
      counts.set(name, value);
      updateBubbles();
    }
  };
  const dismiss = () => {
    const [own] = active?.steps ?? [];
    const first = step();
    active = undefined;
    resuming = undefined;
    if (own) {
      deck().dismiss(own);
    }
    if (first) {
      deck().dismiss(first);
    }
  };
  const help = createHelpProviders({
    context,
    onClose: dismiss,
    onUnread: (unread) => count("chat", unread),
  });
  const openNative = (module: Guide, reason = "launcher") => {
    const provider = providerOf(module) ?? "";
    const first = step();
    if (first && home && isGuideShown(home)) {
      deck().hide(first);
    }
    if (!help.open(provider)) {
      dismiss();
      return;
    }
    if (home) {
      badges().remove(home);
      hidesBadge = true;
    }
    if (!active) {
      active = module;
      const [own] = module.steps;
      if (own) {
        deck().adopt(own, outsideView(), reason);
      }
    }
  };
  const fitScreen = () => {
    const container = element();
    const style = fieldsAt(step()?.content, "props.style");
    if (!container) {
      return;
    }
    const wanted = whole(String(style.height));
    const room =
      viewport().height -
      whole(String(style.bottom)) -
      whole(String(style.top));
    if (room <= wanted) {
      container.style.height = px(room - 10);
    } else if (whole(container.style.height) !== wanted) {
      container.style.height = px(wanted);
    }
  };
  /** Remove the module that shows, and an old view of the next one. */
  const takeAway = (own: Step) => {
    const [previous] = active?.steps ?? [];
    if (previous?.view && previous !== own) {
      previous.view.remove();
      previous.view = undefined;
    }
    if (own !== step()) {
      own.view?.remove();
    }
  };
  interface Swap {
    /** Where the new view comes from, or none to replace the old one at once. */
    direction?: string | undefined;
    reports?: boolean;
  }
  interface Filling {
    container: HTMLElement;
    direction: string | undefined;
    first: Step;
    old: HTMLElement;
    reports: boolean;
  }
  const fill = (
    own: Step,
    nodes: Fields,
    { container, direction, first, old, reports }: Filling
  ) => {
    const target = own.guide;
    const before = old.dataset.pendoGuideId ?? null;
    takeAway(own);
    active = target === home ? undefined : target;
    own.isDark = first.isDark;
    const { element: built, removeRules } = build(
      withItemSelectors(nodes),
      own,
      container.getRootNode()
    );
    built.dataset.pendoGuideId = target.id;
    const inner = built.matches(homeMark) ? built : innerOf(built);
    if (own.isDark) {
      darken(inner);
    }
    const distance = distanceOf(container, direction);
    if (distance === 0) {
      old.remove();
    } else {
      inner.style.transition = `left ${slide}ms`;
      old.style.transition = `left ${slide}ms`;
      inner.style.left = px(distance);
    }
    insertView(container, inner);
    addChat(inner, providerFor(target));
    const layOut = () => {
      const usesFlexbox = Boolean(first.guide.attributes.useFlexbox);
      fit(container, inner);
      if (kindOf(target) !== "AnnouncementsModule") {
        layOutRows(inner, usesFlexbox);
        return;
      }
      layOutNews(childrenOf(target), inner, usesFlexbox);
    };
    growRows(inner);
    layOut();
    inner.style.left = "0px";
    if (distance !== 0) {
      old.style.left = px(-distance);
      sliding = later(signal, slide, () => {
        old.remove();
        sliding = undefined;
      });
    }
    own.view =
      own === first && first.view
        ? { ...first.view, container: inner, fit: layOut, redraw: layOut }
        : {
            base: container,
            container: inner,
            fit: layOut,
            place: fitScreen,
            redraw: layOut,
            remove() {
              removeRules();
              inner.remove();
            },
          };
    focusEntry(inner, before);
    if (reports) {
      deck().adopt(own, own.view, "launcher");
    }
    if (kindOf(target) === "AnnouncementsModule") {
      // oxlint-disable-next-line no-use-before-define -- These functions call each other after setup.
      announcements.start();
      // oxlint-disable-next-line no-use-before-define -- These functions call each other after setup.
      void loadAnnouncements(target);
    }
  };
  /** Fill the open center with another module, or with its home. */
  const swap = (target: Guide, { direction, reports = true }: Swap = {}) => {
    const container = element();
    const old = container?.querySelector<HTMLElement>(homeMark);
    const [own] = target.steps;
    const first = step();
    if (sliding || !container || !old || !own || !first) {
      return;
    }
    if (isNative(target)) {
      active = undefined;
      openNative(target);
      return;
    }
    if (own.content) {
      fill(own, own.content, { container, direction, first, old, reports });
    }
  };
  const loadAll = async (steps: (Step | undefined)[]) => {
    const failures = await Promise.all(
      steps.map(async (item) => {
        try {
          if (item) {
            await content.fetch(item);
          }
        } catch (error) {
          if (!signal.aborted) {
            report("Pendo could not load a module", errorOf(error));
          }
          return item;
        }
      })
    );
    return failures.filter((item) => item !== undefined);
  };
  const loadAnnouncements = async (module: Guide) => {
    const missing = offers(module)
      .map(({ steps }) => steps[0])
      .filter((item) => item && !item.content);
    if (missing.length === 0) {
      return;
    }
    await loadAll(missing);
    if (!signal.aborted && active === module) {
      swap(module, { reports: false });
    }
  };
  const applyOffers = (offered: Guide[]) => {
    if (!home) {
      return;
    }
    if (offered.length > 0) {
      hidesBadge = isNative(active);
      return;
    }
    if (home.launch.has("badge")) {
      const first = step();
      if (first && isGuideShown(home)) {
        deck().hide(first);
      }
      badges().remove(home);
      for (const guide of modules.flatMap((module) => childrenOf(module))) {
        if (guide.control) {
          markControlled(guide);
        }
      }
      hidesBadge = true;
      active = undefined;
    } else if (home.launch.has("dom")) {
      isEmpty = true;
    }
  };
  /** Whether the guides of the open module changed since the last look. */
  const noteGuides = () => {
    const before = shownGuides;
    shownGuides = active
      ? JSON.stringify(
          childrenOf(active)
            .filter(({ id }) => !refused.has(id))
            .map((guide) => [
              guide.id,
              guide.attributes.isAnnouncement
                ? null
                : guide.steps.map(({ progress }) => progress.seenState),
            ])
        )
      : "";
    return active !== undefined && before !== "" && before !== shownGuides;
  };
  /** Follow what the modules can offer while the center is open. */
  const updateOpen = () => {
    const known = home;
    if (!known) {
      return;
    }
    const offered = modules.filter((module) => holds(module));
    const changed = noteGuides();
    withContent = new Set(offered);
    lead = undefined;
    const names = offered.map(({ id }) => id).join(",");
    let homeChanged = false;
    if (!active) {
      homeChanged = shownModules !== "" && shownModules !== names;
      shownModules = names;
    }
    applyOffers(offered);
    if (offered.length === 1) {
      [lead] = offered;
      if (
        lead &&
        ((!active && homeChanged) || (active && active !== lead) || changed)
      ) {
        swap(lead);
      }
    } else if (active) {
      if (!offered.includes(active)) {
        swap(known, { direction: "left" });
      } else if (changed) {
        swap(active);
      }
    } else if (homeChanged) {
      swap(known);
    }
    const continuing = offered.find((module) => continues(module, last()));
    if (isNative(continuing) && !continuing?.attributes.doNotResume) {
      resuming = continuing;
    }
    if (element()) {
      fitScreen();
    }
  };
  /** One module with something to offer is enough for a closed center. */
  const updateClosed = () => {
    const first = modules.find((module) => holds(module));
    withContent = new Set(first ? [first] : []);
    applyOffers(first ? [first] : []);
  };
  const update = () => {
    if (!home) {
      return;
    }
    isEmpty = false;
    if (isGuideShown(home) || !isLeader()) {
      updateOpen();
    } else {
      updateClosed();
    }
    updateBubbles();
  };
  const announcements = watchAnnouncements({
    element: () =>
      active && kindOf(active) === "AnnouncementsModule"
        ? active.steps[0]?.view?.container
        : undefined,
    find: (id) => guides.find(id),
    onSeen(guide, wasNew) {
      const [own] = guide.steps;
      if (!own || !active) {
        return;
      }
      if (wasNew && !hasSeen(guide)) {
        count(active.id, (counts.get(active.id) ?? 0) - 1);
      }
      deck().markAnnounced(own);
    },
    signal,
  });
  every(signal, slide, () => {
    for (const provider of providers) {
      if (home && providerTypes.has(provider.name)) {
        help.prepare(provider);
      }
    }
  });
  signal.addEventListener("abort", bubble.remove, { once: true });
  const lists: ListSource = {
    hasContent: (module) => withContent.has(module),
    hasSeen,
    home: () => home,
    look,
    offer(id) {
      const guide = guides.find(id);
      if (guide && refused.has(guide.id)) {
        markControlled(guide);
        return;
      }
      return guide;
    },
    unseen: (name) => counts.get(name) ?? 0,
  };
  return {
    /** The module that shows now. */
    active: () => active,
    /** Whether the badge of the center can show. */
    allowsBadge: () => !hidesBadge,
    dismiss,
    element,
    /** What the view of the home starts with. */
    entry(own: Step) {
      if (own.guide !== home || !own.content) {
        return own.content;
      }
      updateOpen();
      return withItemSelectors(
        withoutMirror(own.content, fieldsAt(home.attributes, "badge").ignoreRTL)
      );
    },
    home(direction?: string) {
      if (home) {
        swap(home, { direction: direction ?? "left" });
      }
    },
    /** Whether a guide is the home of this center, or one of its modules. */
    isOwn: (guide: Guide) => guide === home || modules.includes(guide),
    lists,
    onClick(source: Element) {
      const props = home && describeCenterClick(source, active);
      const own = (active ?? home)?.steps[0];
      if (props && own) {
        events.activity(own, props);
      }
    },
    /** Go from the home to the only module, or tell that there is nothing. */
    onDrawn(own: Step) {
      if (own.guide !== home || active) {
        return;
      }
      if (lead) {
        swap(lead);
      } else if (isEmpty) {
        const empty = element()?.querySelector<HTMLElement>(
          "#pendo-resource-center-empty-state-container"
        );
        if (empty) {
          empty.style.display = "block";
        }
      }
    },
    onHidden(own: Step) {
      if (own.guide === home) {
        const [other] = active?.steps ?? [];
        if (other?.view) {
          other.view.remove();
          other.view = undefined;
        }
        if (!isNative(active)) {
          active = undefined;
        }
        shownModules = "";
        shownGuides = "";
        sliding?.();
        sliding = undefined;
      }
    },
    open(id: string | undefined, direction?: string) {
      const module = modules.find((item) => item.id === id);
      if (module) {
        swap(module, { direction: direction ?? "left" });
      }
    },
    /** Go straight to a native chat instead of the home. Returns whether that happened. */
    opensNative() {
      if (lead && isNative(lead)) {
        openNative(lead);
        return true;
      }
      if (resuming) {
        openNative(resuming, "continue");
        resuming.attributes.doNotResume = true;
        return true;
      }
      return false;
    },
    /** Start with the guides that the server just sent. */
    async receive() {
      const all = guides.all();
      const homes = all.filter(
        ({ isFrameProxy, isResourceCenterHome }) =>
          isResourceCenterHome && !isFrameProxy
      );
      home = homes.find(({ data }) => data.state === "staged") ?? homes[0];
      const state: Value = home?.data.state;
      modules = home
        ? all.filter(
            (guide) =>
              !guide.isFrameProxy &&
              guide.isResourceCenterModule &&
              guide.data.state === state
          )
        : [];
      active = undefined;
      lead = undefined;
      hidesBadge = true;
      counts.clear();
      refused.clear();
      bubble.remove();
      if (!home) {
        return;
      }
      counts.set("chat", 0);
      for (const module of modules) {
        if (kindOf(module) === "AnnouncementsModule") {
          counts.set(
            module.id,
            childrenOf(module).filter(
              (guide) => !guide.control && !hasSeen(guide)
            ).length
          );
        }
      }
      const failed = await loadAll([
        step(),
        ...modules.map(({ steps }) => steps[0]),
      ]);
      modules = modules.filter(
        ({ steps: [first] }) => first && !failed.includes(first)
      );
      const accepted = await Promise.all([home, ...modules].map(validate));
      if (accepted.includes(false)) {
        // Nothing but the API can open a center that the page refuses.
        home.launch = new Set(["api"]);
        home.launchMethod = "api";
      }
    },
    selectorOf: () => textAt(home?.attributes, "activation.selector"),
    update,
  };
};
export type ResourceCenter = ReturnType<typeof createResourceCenter>;
