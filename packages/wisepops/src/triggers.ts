import type { Scope } from "@ownside/widget/scope";

import { never, watchSignals } from "./exit.js";
import type { Exit } from "./exit.js";
import type { PageData } from "./page-data.js";
import type { Scenario, Trigger } from "./scenario.js";
import type { CampaignId } from "./session.js";
import type { State } from "./state.js";

const second = 1000;
/** Load a campaign this long before it has to appear. */
const early = 500;
const latest = 5000;

const isElement = ({ type }: Trigger) => type === "hover" || type === "click";
interface Parts {
  exit: Exit;
  pageData: PageData;
  scope: Scope;
  state: State;
}

/** Decide when a campaign is prepared and when it appears. */
export const createTriggers = ({ exit, pageData, scope, state }: Parts) => {
  const { session } = state;
  const chosen = new Map<string, Promise<null>>();
  const wait = (delay: number) => {
    const { promise, resolve } = Promise.withResolvers<null>();
    scope.timeout(() => resolve(null), delay);
    return promise;
  };
  const isTab = (id: CampaignId) => session.tab(id) !== undefined;
  /** Wait until an element is on or near the screen. */
  const near = async (selector: string | undefined, rootMargin?: string) => {
    if (!selector) {
      return null;
    }
    const nodes = document.querySelectorAll(selector);
    if (!nodes.length) {
      return never();
    }
    const { promise, resolve } = Promise.withResolvers<null>();
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some(({ isIntersecting }) => isIntersecting)) {
          resolve(null);
        }
      },
      rootMargin ? { rootMargin } : {}
    );
    const release = scope.add(() => observer.disconnect());
    for (const node of nodes) {
      observer.observe(node);
    }
    await promise;
    release();
    return null;
  };
  /** Mark a depth of the page with an invisible element. */
  const depthMarker = (percent: number) => {
    const name = `observer-pixel-${percent}`;
    if (!document.querySelector(`.${name}`)) {
      const marker = document.createElement("div");
      marker.className = name;
      Object.assign(marker.style, {
        height: "1px",
        left: "0",
        marginTop: "100vh",
        pointerEvents: "none",
        position: "absolute",
        top: `${(percent / 100) * document.body.clientHeight}px`,
        width: "1px",
      });
      document.body.append(marker);
      scope.add(() => marker.remove());
    }
    return `.${CSS.escape(name)}`;
  };
  const depth = ({ scrollPercent }: Trigger, buffer: number) =>
    near(scrollPercent ? depthMarker(scrollPercent - buffer) : undefined);
  const landing = (
    { id, selector, type }: Scenario,
    delay: number | undefined,
    instant: boolean
  ) => {
    if (delay && !isTab(id)) {
      const elapsed = Date.now() - pageData.arrival().getTime();
      return wait(delay * second - (instant ? 0 : early) - elapsed);
    }
    return near(type === "embed" && !instant ? selector : undefined, "100%");
  };
  const prepare = async (scenario: Scenario, trigger: Trigger) => {
    switch (trigger.type) {
      case "landing": {
        return landing(scenario, trigger.delay, false);
      }
      case "exit": {
        if (trigger.delay) {
          await landing(scenario, trigger.delay, false);
        }
        const leaving = exit.watch(trigger, () => session.data().pageviews);
        return trigger.lazy ? leaving : null;
      }
      case "ai": {
        const signal = watchSignals(scope, trigger.aiTriggers ?? []);
        chosen.set(String(scenario.id), signal);
        return trigger.lazy ? signal : null;
      }
      case "scroll": {
        return depth(trigger, 1);
      }
      case "hover": {
        return near(`#${CSS.escape(trigger.hoverElement ?? "")}`, "50%");
      }
      case "click": {
        return near(
          `[href*="${CSS.escape(trigger.clickAnchor ?? "")}"]`,
          "50%"
        );
      }
      default: {
        return null;
      }
    }
  };
  const fire = (scenario: Scenario, trigger: Trigger) => {
    switch (trigger.type) {
      case "custom_event":
      case "landing": {
        return landing(
          scenario,
          trigger.type === "landing" ? trigger.delay : undefined,
          true
        );
      }
      case "exit": {
        return exit.wait();
      }
      case "scroll": {
        return depth(trigger, 0);
      }
      case "ai": {
        return chosen.get(String(scenario.id)) ?? never();
      }
      default: {
        return never();
      }
    }
  };
  /** Run on every hover or click of the elements that a trigger names. */
  const onElement = (
    { clickAnchor, hoverElement, type }: Trigger,
    task: () => void
  ) => {
    if (type === "hover") {
      const node = document.querySelector(`#${CSS.escape(hoverElement ?? "")}`);
      return node
        ? scope.listen(node, "mouseenter", task)
        : scope.add(() => {
            // There is nothing to remove.
          });
    }
    return scope.listen(document.body, "click", ({ target }) => {
      const selector = `[href$="${CSS.escape(clickAnchor ?? "")}"]`;
      if (target instanceof Element && target.closest(selector)) {
        task();
      }
    });
  };
  return {
    /** Wait for the moment to load a campaign, at most until the page is idle. */
    async prepared(scenario: Scenario, cancelled: Promise<null>) {
      if (isTab(scenario.id)) {
        return;
      }
      await Promise.race([
        ...scenario.triggers.map((trigger) => prepare(scenario, trigger)),
        wait(latest),
        cancelled,
      ]);
    },
    signal: (id: CampaignId) => chosen.get(String(id)),
    /** Run a task when a campaign has to appear. Hover and click can repeat. */
    whenFired(scenario: Scenario, task: () => void) {
      let active = true;
      const run = () => {
        if (active && scope.active) {
          task();
        }
      };
      const stops = scenario.triggers
        .filter(isElement)
        .map((trigger) => onElement(trigger, run));
      const others = scenario.triggers.filter((trigger) => !isElement(trigger));
      const first = async () => {
        await Promise.race(others.map((trigger) => fire(scenario, trigger)));
        run();
      };
      if (others.length) {
        first();
      }
      return () => {
        active = false;
        for (const stop of stops) {
          stop();
        }
      };
    },
  };
};
export type Triggers = ReturnType<typeof createTriggers>;
