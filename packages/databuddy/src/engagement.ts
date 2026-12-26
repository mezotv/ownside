import { describeElement, fieldSelector } from "./describe.js";

const scriptScheme = `${"javascript"}:`;
const rageWindow = 1000;
const deadDelay = 2500;
const reactionWindow = 300;
const busyInterval = 250;
const interactive =
  'a,button,input,select,textarea,summary,label,[role="button"],[role="link"],[role="tab"],[role="menuitem"],[onclick],[data-track]';
/** Repeated clicks on these have a purpose, or change nothing in the document. */
const selfChanging =
  'html,body,canvas,video,audio,label,select,textarea,[aria-selected="true"],[aria-expanded="true"],[aria-pressed="true"],[role="radio"][aria-checked="true"],[role="menuitemradio"][aria-checked="true"],input:not([type="button"]):not([type="submit"]):not([type="reset"]):not([type="image"])';
const interactions = [
  "mousedown",
  "keydown",
  "scroll",
  "touchstart",
  "click",
  "mousemove",
];

const emptyCounts = () => ({
  clickCount: 0,
  copyCount: 0,
  deadClickCount: 0,
  deadClickTarget: "",
  errorCount: 0,
  formFieldCount: 0,
  formSubmitCount: 0,
  interactionCount: 0,
  keyCount: 0,
  lastFormField: "",
  rageClickCount: 0,
  rageClickTarget: "",
  scrollCount: 0,
});
const counters = new Map([
  ["click", "clickCount"],
  ["keydown", "keyCount"],
  ["scroll", "scrollCount"],
] as const);

const isPageActive = () =>
  document.visibilityState === "visible" && document.hasFocus();
const isSelfChanging = (element: Element) =>
  element.matches(selfChanging) ||
  (element instanceof HTMLElement && element.isContentEditable);

export interface EngagementOptions {
  /** Name the elements inside this part of the page. Other elements are only counted. */
  captureScope: ParentNode | undefined;
  mayCapture: () => boolean;
  maskPatterns: readonly string[] | undefined;
}

/** Measure what a visitor does on the current page. */
export const createEngagement = ({
  captureScope,
  mayCapture,
  maskPatterns,
}: EngagementOptions) => {
  let activeMs = 0;
  let activeSince = 0;
  let counts = emptyCounts();
  let firstInteractionAt = 0;
  let maxScrollDepth = 0;
  /** Changes with every page, so that later results cannot count for it. */
  let page = Symbol("page");
  let startedAt = Date.now();

  const reset = () => {
    counts = emptyCounts();
    startedAt = Date.now();
    activeMs = 0;
    activeSince = isPageActive() ? startedAt : 0;
    firstInteractionAt = 0;
    maxScrollDepth = 0;
    page = Symbol("page");
  };
  const updateActive = () => {
    const now = Date.now();
    if (activeSince) {
      activeMs += now - activeSince;
    }
    activeSince = isPageActive() ? now : 0;
  };
  const describe = (element: Element) =>
    captureScope?.contains(element)
      ? describeElement(element, maskPatterns)
      : "";

  const countInteraction = ({ type }: Event) => {
    counts.interactionCount += 1;
    firstInteractionAt ||= Date.now();
    for (const [name, counter] of counters) {
      if (name === type) {
        counts[counter] += 1;
      }
    }
  };

  /** Count interactions, repeated clicks and clicks without any effect. */
  const observe = (signal: AbortSignal) => {
    const listen = (
      target: EventTarget,
      type: string,
      listener: (event: Event) => void,
      capture = false
    ) => {
      let last = Number.NEGATIVE_INFINITY;
      const isBusy = type === "mousemove" || type === "scroll";
      target.addEventListener(
        type,
        (event) => {
          const now = Date.now();
          if (isBusy && now - last < busyInterval) {
            return;
          }
          last = now;
          if (mayCapture()) {
            listener(event);
          }
        },
        { capture, passive: true, signal }
      );
    };
    for (const type of interactions) {
      listen(window, type, countInteraction);
    }

    const pending = new Set<ReturnType<typeof setTimeout>>();
    let changedAt = 0;
    let checkedAt = 0;
    let clickedAt = 0;
    let previous: Element | undefined;
    let hasSelection = false;
    let streak = 0;
    let streakAt = 0;
    let streakPage: symbol | undefined;
    // oxlint-disable-next-line prefer-const
    let changes: MutationObserver | undefined;
    const noteChange = () => {
      changedAt = Date.now();
      for (const timer of pending) {
        clearTimeout(timer);
      }
      pending.clear();
      changes?.disconnect();
    };
    changes = new MutationObserver((records) => {
      const isRelevant = records.some(
        ({ target, type }) =>
          type !== "childList" || !document.head?.contains(target)
      );
      if (isRelevant) {
        noteChange();
      }
    });
    /** Some effects of a click do not change the document. */
    const noteReaction = () => {
      const now = Date.now();
      if (now - checkedAt < reactionWindow) {
        noteChange();
      } else if (now - clickedAt < reactionWindow) {
        changedAt = now;
      }
    };
    signal.addEventListener("abort", noteChange, { once: true });

    const checkEffect = (
      event: Event,
      element: Element | null,
      now: number
    ) => {
      const checked = element && !isSelfChanging(element) ? element : undefined;
      if (checked) {
        checkedAt = now;
      }
      const { href } = location;
      const clickedPage = page;
      changes?.observe(document, {
        attributes: true,
        characterData: true,
        childList: true,
        subtree: true,
      });
      const timer = setTimeout(() => {
        pending.delete(timer);
        if (!pending.size) {
          changes?.disconnect();
        }
        const link = checked?.closest<HTMLAnchorElement>("a[href]");
        const isScript = link?.getAttribute("href")?.startsWith(scriptScheme);
        const navigates =
          link && !isScript && !(event.defaultPrevented && link.href !== href);
        const isSamePage = location.href === href && page === clickedPage;
        if (checked && !navigates && isSamePage) {
          counts.deadClickCount += 1;
          counts.deadClickTarget = describe(checked);
        }
      }, deadDelay);
      pending.add(timer);
    };
    const checkRepetition = (
      target: Element,
      element: Element | null,
      now: number
    ) => {
      const clicked = element ?? target;
      const isRepeated =
        clicked === previous &&
        now - clickedAt <= rageWindow &&
        streakPage === page;
      streak = isRepeated ? streak + 1 : 1;
      streakAt = isRepeated ? streakAt : now;
      streakPage = page;
      hasSelection =
        (streak > 1 && hasSelection) || Boolean(getSelection()?.toString());
      previous = clicked;
      clickedAt = now;
      const hasEffect =
        changedAt >= streakAt ||
        isSelfChanging(clicked) ||
        (!element && hasSelection);
      if (streak === 3 && !hasEffect) {
        counts.rageClickCount += 1;
        counts.rageClickTarget = describe(
          element ?? target.closest("svg") ?? target
        );
      }
    };
    listen(
      window,
      "click",
      (event) => {
        const { target } = event;
        const isDirect =
          event.isTrusted &&
          target instanceof Element &&
          event.composedPath()[0] === target;
        if (isDirect) {
          const now = Date.now();
          const element = target.closest(interactive);
          checkEffect(event, element, now);
          checkRepetition(target, element, now);
        }
      },
      true
    );

    const react = { capture: true, passive: true, signal };
    window.addEventListener("blur", noteReaction, { signal });
    for (const type of ["change", "invalid", "scroll", "toggle"]) {
      document.addEventListener(type, noteReaction, react);
    }
    window.navigation?.addEventListener("navigate", noteReaction, { signal });
    listen(document, "copy", () => {
      counts.copyCount += 1;
      noteReaction();
    });

    let fields = new WeakSet<Element>();
    let fieldsPage = page;
    listen(document, "focusin", ({ target }) => {
      const field = target instanceof Element ? target : undefined;
      if (!field?.matches(fieldSelector) || !field.closest("form")) {
        return;
      }
      if (fieldsPage !== page) {
        fields = new WeakSet();
        fieldsPage = page;
      }
      if (!fields.has(field)) {
        fields.add(field);
        counts.formFieldCount += 1;
        counts.lastFormField = describe(field);
      }
    });
    listen(document, "submit", (event) => {
      counts.formSubmitCount += 1;
      setTimeout(() => {
        if (!event.defaultPrevented) {
          noteReaction();
        }
      }, 0);
    });
  };

  return {
    countError() {
      counts.errorCount += 1;
    },
    get maxScrollDepth() {
      return maxScrollDepth;
    },
    set maxScrollDepth(depth: number) {
      maxScrollDepth = depth;
    },
    observe,
    get page() {
      return page;
    },
    reset,
    /** Follow whether the visitor is looking at the page. */
    start(signal: AbortSignal) {
      activeSince = isPageActive() ? Date.now() : 0;
      document.addEventListener("visibilitychange", updateActive, { signal });
      window.addEventListener("focus", updateActive, { signal });
      window.addEventListener("blur", updateActive, { signal });
    },
    summary(now: number) {
      const active = activeMs + (activeSince ? now - activeSince : 0);
      return {
        ...counts,
        activeTime: Math.round(active / 1000),
        maxScrollDepth: Math.round(maxScrollDepth),
        timeOnPage: Math.round((now - startedAt) / 1000),
        timeToFirstInteraction: firstInteractionAt
          ? Math.max(0, firstInteractionAt - startedAt)
          : 0,
      };
    },
  };
};
export type Engagement = ReturnType<typeof createEngagement>;
