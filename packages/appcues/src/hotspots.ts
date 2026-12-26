import { every, later } from "@ownside/core/client";
import { fieldsOf, textOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import { waitForAdvance } from "./advance.js";
import { drawBackdrop } from "./backdrop.js";
import { topic } from "./bus.js";
import type { FlowChild } from "./flow.js";
import { isSequential, waitsForClick } from "./flow.js";
import { readProgress, saveProgress } from "./journal.js";
import { locate, scrollToTarget, selectorsOf } from "./locate.js";
import type { LinkActions } from "./markup.js";
import { contentActions, onEscape, textOfEvent } from "./modal.js";
import { mount } from "./mount.js";
import {
  focusOn,
  nextFrame,
  node,
  place,
  returnFocus,
  styleDocument,
  tabStops,
} from "./nodes.js";
import type { StepContext, StepFactory } from "./runs.js";
import type { Point, Tooltip } from "./tooltip.js";
import { createBeacon, createTooltip, layerOf, pointOf } from "./tooltip.js";

interface Tip {
  child: FlowChild;
  /** Placed in the page once its element was found. */
  drawn?: Drawn;
  expandedAt?: number;
  isActive: boolean;
  isOpened: boolean;
  leaving: boolean;
  movedAt: number;
  point?: Point | undefined;
  resizedAt?: number;
  beaconSettled: boolean;
  tooltipSettled: boolean;
}
interface Drawn {
  backdrop?: Element | undefined;
  beacon: ReturnType<typeof createBeacon>;
  holder: HTMLElement;
  hotspot: HTMLElement;
  tooltip: Tooltip;
}
/** What differs between beacons that open on a click and a guided tour. */
interface Conduct {
  /** Without it, the visitor opens the first tip. */
  begin?: () => void;
  /** The text of the button below a tip. */
  button?: (index: number) => string | undefined;
  inserted?: (tip: Tip) => void;
  link: (tip: Tip) => (event: Event, step: string) => void;
  press?: (event: Event, tip: Tip) => void;
}

const interval = 200;
const settleTime = 200;
const openTime = 1000;
const leaveTime = 300;
const measureDelay = 50;
const navigationTime = 10_000;

const isSame = (first: Point | undefined, second: Point) =>
  first !== undefined &&
  first.found.element === second.found.element &&
  first.fixed === second.fixed &&
  first.isVisible === second.isVisible &&
  first.x === second.x &&
  first.y === second.y &&
  first.found.visibleBox.top === second.found.visibleBox.top &&
  first.found.visibleBox.left === second.found.visibleBox.left;

/** Draws the tips of one step and keeps them next to their elements. */
const createStage = (
  { flow, host, hub, signal, step, theme }: StepContext,
  conductOf: (stage: Stage) => Conduct
) => {
  const { attributes } = step;
  const sequential = isSequential(step);
  const tips = step.children.map((child): Tip => ({
    beaconSettled: false,
    child,
    isActive: !sequential,
    isOpened: false,
    leaving: false,
    movedAt: 0,
    tooltipSettled: false,
  }));
  const list = node("div", { class: "hotspots appcues-hotspots" });
  const layer = node(
    "appcues-layer",
    { class: `appcues--theme-${theme.id}` },
    list
  );
  const styling: Fields = theme.styling;
  const before = document.activeElement;
  let current: Tip | undefined;
  let isScrolling = false;
  let isShowing = false;
  let isReady = false;
  const wanted = topic<Tip>();

  const skip = () => host.skip(current?.child.id);
  const skipStyle = () => {
    if (!attributes.skippable) {
      return;
    }
    return attributes.skippable_display_type === "exit-symbol"
      ? "exit-symbol"
      : "text";
  };
  const update = (tip: Tip) => {
    const { drawn, point } = tip;
    if (!drawn || !point) {
      return;
    }
    const { beacon, holder, hotspot, tooltip } = drawn;
    const chosen = layerOf(tip.child, point, Boolean(attributes.backdrop));
    place(beacon.node, {
      left: `${point.x}px`,
      position: point.fixed ? "fixed" : "absolute",
      top: `${point.y}px`,
      "z-index": chosen,
    });
    beacon.setLayer(chosen);
    tooltip.place(point, chosen);
    const visible = !tip.leaving && isShowing && point.isVisible;
    const settled = sequential ? tip.tooltipSettled : tip.beaconSettled;
    hotspot.classList.toggle("apc-hidden", !(visible && settled));
    tooltip.frame.classList.toggle(
      "appcues-tooltip-hidden",
      tip.expandedAt === undefined
    );
    tooltip.frame.classList.toggle(
      "apc-hidden",
      !(visible && tip.tooltipSettled)
    );
    drawn.backdrop?.remove();
    const isLit = isScrolling || tip.isOpened;
    drawn.backdrop = isLit
      ? drawBackdrop(attributes, tip.child, point, isScrolling)
      : undefined;
    if (drawn.backdrop) {
      holder.prepend(drawn.backdrop);
    }
  };
  const updateAll = () => {
    for (const tip of tips) {
      update(tip);
    }
  };

  const conduct = conductOf({
    /** Open the tooltip of a tip and report it. */
    activate(tip) {
      tip.expandedAt = Date.now();
      tip.isOpened = true;
      host.activate(tip.child.id);
      update(tip);
      nextFrame(signal, () => {
        const target = tip.drawn?.tooltip.frame.contentDocument;
        focusOn(target ? tabStops(target)[0] : undefined);
      });
    },
    current: () => current,
    enter(tip) {
      current = tip;
    },
    host,
    interacted: (tip, type, interaction) =>
      host.journal.interacted(step, tip.child.id, type, interaction),
    /** Take a tip away and report that it closed. */
    leave(tip) {
      tip.leaving = true;
      update(tip);
      if (current === tip) {
        current = undefined;
      }
      host.deactivate(tip.child.id);
      const { drawn } = tip;
      delete tip.drawn;
      tip.isActive = false;
      later(signal, leaveTime, () => {
        drawn?.holder.remove();

        for (const other of tips.slice(tips.indexOf(tip) + 1)) {
          other.drawn?.tooltip.reload(!sequential);
        }
      });
    },
    page: hub.signal,
    restarted: () => host.journal.revealed(step),
    setScrolling(value) {
      isScrolling = value;
      updateAll();
    },
    show(tip) {
      Object.assign(tip, {
        beaconSettled: false,
        expandedAt: undefined,
        isActive: true,
        isOpened: false,
        leaving: false,
        tooltipSettled: false,
      });
      wanted.emit(tip);
    },
    signal,
    tips,
    waitsForClick: (tip) => waitsForClick(step, tip.child),
  });

  const draw = (tip: Tip) => {
    if (!tip.isActive || !tip.point || !isReady) {
      return;
    }
    if (tip.drawn) {
      if (!tip.drawn.holder.isConnected) {
        list.append(tip.drawn.holder);
      }
      update(tip);
      return;
    }
    const { child } = tip;
    const beacon = createBeacon(attributes, styling);
    const own = contentActions(hub, host, child.id);
    const actions: LinkActions = {
      ...own,
      move: conduct.link(tip),
      profile: (_event, properties) => own.profile(properties),
      track: (_event, name, properties) => own.track(name, properties),
    };
    const tooltip = createTooltip({
      actions,
      button: conduct.button?.(tips.indexOf(tip)),
      child,
      isLegacy: flow.format === 1,
      isModal: Boolean(attributes.backdrop_solid_edge),
      onButton: (event) => conduct.link(tip)(event, "next"),
      onReady(target) {
        if (attributes.skippable) {
          onEscape(signal, [target], skip);
        }
      },
      onResize() {
        tip.resizedAt = Date.now();
        update(tip);
      },
      onSkip: skip,
      signal,
      skip: skipStyle(),
      theme: theme.sheet,
    });
    const hotspot = node(
      "div",
      {
        "aria-haspopup": "dialog",
        "aria-label": "Hotspot (open by clicking or pressing space/enter)",
        class: `${textOf(styling.hotspotClass) || "hotspot"} apc-hidden${beacon.isHidden ? " apc-beacon-hidden" : ""}`,
        id: `hs-${child.id}`,
        role: "alertdialog",
      },
      beacon.node,
      tooltip.frame
    );
    const press = (event: Event) => {
      event.stopPropagation();
      conduct.press?.(event, tip);
    };
    beacon.node.addEventListener("mouseup", press);
    beacon.node.addEventListener("keydown", (event) => {
      if (event.key === " " || event.key === "Enter") {
        event.preventDefault();
        press(event);
      }
    });
    const holder = node("div", { class: "apc-sequential-hotspot" }, hotspot);
    tip.drawn = { beacon, holder, hotspot, tooltip };
    const following = tips
      .slice(tips.indexOf(tip) + 1)
      .find((other) => other.drawn?.holder.isConnected);
    if (following?.drawn) {
      following.drawn.holder.before(holder);
    } else {
      list.append(holder);
    }
    update(tip);
    nextFrame(signal, () => conduct.inserted?.(tip));
  };
  wanted.on(signal, draw);

  /** Look for the elements again, and report the ones that went or came back. */
  const look = () => {
    const now = Date.now();
    const errors = new Map<string, string>();
    const points = new Map<Tip, Point>();
    for (const tip of tips) {
      const found = locate(selectorsOf(tip.child.data));
      if ("problem" in found) {
        errors.set(tip.child.id, found.problem);
      } else {
        points.set(tip, pointOf(tip.child, found));
      }
    }
    const changed = tips.some((tip) => {
      const point = points.get(tip);
      return point
        ? !isSame(tip.point, point)
        : tip.point !== undefined || !isReady;
    });
    const isDue = tips.some((tip) => now - tip.movedAt > openTime);
    if (changed || isDue) {
      for (const tip of tips) {
        tip.point = points.get(tip);
        tip.movedAt = now;
        if (!tip.point) {
          tip.drawn?.holder.remove();
        }
      }
    }
    if (changed) {
      host.journal.childErrors(step, errors);
      host.journal.childrenFound(
        step,
        [...points.keys()].map(({ child }) => child)
      );
    }
    // A listener of these events can withdraw consent.
    if (signal.aborted) {
      return;
    }
    for (const tip of tips) {
      tip.beaconSettled ||= now - tip.movedAt > settleTime;
      const { expandedAt, resizedAt } = tip;
      if (expandedAt !== undefined && !tip.tooltipSettled) {
        tip.tooltipSettled =
          (resizedAt !== undefined && now - resizedAt > settleTime) ||
          now - expandedAt > openTime;
      }
    }
    if (!isReady) {
      isReady = true;
      host.ready();
    }
    for (const tip of tips) {
      draw(tip);
    }
  };

  const undo = styleDocument(document, [
    textOf(styling.globalHotspotStyling) ?? "",
  ]);
  const holder = mount(hub.site, layer);
  if (attributes.skippable) {
    onEscape(signal, [document], skip);
  }
  every(signal, interval, look);
  look();
  return {
    ...(conduct.begin ? { begin: conduct.begin } : null),
    leave() {
      isShowing = false;
      updateAll();
    },
    remove() {
      holder.remove();
      undo();
      returnFocus(before);
    },
    reveal() {
      isShowing = true;
      updateAll();
    },
  };
};
interface Stage {
  activate: (tip: Tip) => void;
  current: () => Tip | undefined;
  enter: (tip: Tip) => void;
  host: StepContext["host"];
  interacted: (tip: Tip, type: string, interaction: Fields) => void;
  leave: (tip: Tip) => void;
  /** Ends when the client stops, later than the step. */
  page: AbortSignal;
  /** Report the start of the step again. */
  restarted: () => void;
  setScrolling: (value: boolean) => void;
  show: (tip: Tip) => void;
  signal: AbortSignal;
  tips: Tip[];
  waitsForClick: (tip: Tip) => boolean;
}

/** Beacons that the visitor opens in any order. */
const group = (stage: Stage): Conduct => {
  const { current, enter, host, leave, signal, tips } = stage;
  const finish = (endFlow = false) =>
    later(signal, leaveTime, () => host.end(endFlow));
  const isOnly = (tip: Tip) =>
    tips.every((other) => !other.isActive || other === tip);
  const closeCurrent = () => {
    const tip = current();
    if (!tip) {
      return;
    }
    const last = isOnly(tip);
    leave(tip);
    if (last) {
      finish();
    }
  };
  document.addEventListener(
    "click",
    ({ target }) => {
      const inside =
        target instanceof Element && target.closest("appcues-layer .hotspots");
      if (!inside) {
        closeCurrent();
      }
    },
    { signal }
  );
  return {
    link: () => (_event, step) => {
      if (step === "skip") {
        host.skip(current()?.child.id);
      } else if (step.startsWith("end") || step === "skip-and-end-flow") {
        const endFlow = step !== "end";
        const tip = current();
        host.completed(endFlow);
        if (tip) {
          leave(tip);
          finish(endFlow);
        }
      }
    },
    press(_event, tip) {
      const open = current();
      if (open === tip) {
        closeCurrent();
        return;
      }
      host.interact(tip.child.id, tip.child.id, {}, "beacon");
      const unopened = tips.filter(
        (other) => other.isActive && !other.isOpened
      );
      if (open) {
        leave(open);
      }
      enter(tip);
      stage.activate(tip);
      later(signal, measureDelay, () => tip.drawn?.tooltip.measure());
      if (unopened.length === 1 && unopened[0] === tip) {
        host.completed();
      }
    },
  };
};

/** Tips that follow each other. */
const tour = (stage: Stage): Conduct => {
  const { enter, host, leave, signal, tips } = stage;
  const position = (tip: Tip) => tips.indexOf(tip);
  let shown = new AbortController();
  let returning: Tip | undefined;
  const run = (tip: Tip | undefined) => {
    if (!tip) {
      return;
    }
    shown.abort();
    shown = new AbortController();
    enter(tip);
    if (tip.point) {
      scrollToTarget(
        tip.point.found.element,
        1 - Number(tip.child.data.offset_y_percentage)
      );
    }
    stage.show(tip);
  };
  const advance = (tip: Tip, endFlow = false, isLast = endFlow) => {
    leave(tip);
    const next = isLast ? undefined : tips[position(tip) + 1];
    if (next) {
      stage.setScrolling(true);
      run(next);
      return;
    }
    host.completed(endFlow);
    if (stage.waitsForClick(tip)) {
      // The click opens a page. The next step may go on there.
      saveProgress({ navByADTT: true });
      later(stage.page, navigationTime, () => {
        if (Object.keys(readProgress()).length > 0) {
          saveProgress({ navByADTT: undefined });
        }
      });
    }
    later(signal, leaveTime, () => host.end(endFlow));
  };
  const jump = (tip: Tip, target: Tip | undefined) => {
    if (!target || target === tip) {
      return;
    }
    leave(tip);
    host.activate(target.child.id);
    returning = tip;
    run(target);
  };
  const click = (event: Event, tip: Tip, destination: string) =>
    host.interact(tip.child.id, destination, { text: textOfEvent(event) });
  return {
    begin() {
      run(tips[0]);
    },
    button(index) {
      const { hide_next_button: hidden, next_text: text } =
        tips[index]?.child.data ?? {};
      const fallback = index === tips.length - 1 ? "Close" : "Next";
      return hidden ? undefined : textOf(text) || fallback;
    },
    inserted(tip) {
      if (tip.isOpened) {
        return;
      }
      stage.activate(tip);
      if (returning && position(returning) > position(tip)) {
        // Going back reports the tip that was left once more, and the start.
        host.activate(returning.child.id);
        if (position(tip) === 0) {
          stage.restarted();
        }
      }
      returning = undefined;
      later(signal, leaveTime, () => stage.setScrolling(false));
      const conditions = fieldsOf(tip.child.data.ui_conditions);
      const active = AbortSignal.any([signal, shown.signal]);
      waitForAdvance(active, conditions.next, ({ interaction, type }) => {
        stage.interacted(tip, type, interaction);
        advance(tip);
      });
    },
    link: (tip) => (event, step) => {
      const index = position(tip);
      if (/^\d+$/u.test(step)) {
        click(event, tip, `step_${Number(step)}`);
        jump(tip, tips[Number(step)]);
      } else if (step === "next") {
        click(event, tip, index === tips.length - 1 ? "end" : "next");
        advance(tip);
      } else if (step === "prev") {
        click(event, tip, "previous");
        jump(tip, tips[index - 1]);
      } else if (step === "skip") {
        host.skip(tip.child.id);
      } else if (step === "end") {
        click(event, tip, "end");
        advance(tip, false, true);
      } else if (step === "end-flow" || step === "skip-and-end-flow") {
        click(event, tip, "end-flow");
        advance(tip, true);
      }
    },
  };
};

export const createHotspots: StepFactory = (context) =>
  createStage(context, isSequential(context.step) ? tour : group);
