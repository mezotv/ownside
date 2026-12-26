import { isElement, parentElement } from "@ownside/replay/dom";

import type { RecordedEvent } from "./events.js";
import { kinds } from "./kinds.js";
import type { Settings } from "./settings.js";

const period = 2000;
const usualThreshold = 5;
/** Clicks that change the page can be intended, for example in a slideshow. */
const changingThreshold = 8;
const rageSignal = 2;
const changing = new Set<number>([
  kinds.change,
  kinds.scroll,
  kinds.scrollPath,
  kinds.visualOffset,
  kinds.visualOffsetPath,
  kinds.insert,
  kinds.remove,
  kinds.attribute,
  kinds.shadow,
  kinds.text,
  kinds.navigate,
  kinds.load,
  kinds.focus,
  kinds.blur,
  kinds.selection,
  kinds.submit,
  kinds.play,
  kinds.pause,
  kinds.dialogOpen,
  kinds.dialogClosed,
]);

const matches = (element: Element, selector: string) => {
  try {
    return element.matches(selector);
  } catch {
    return false;
  }
};

const isField = (element: Element) =>
  /^(?:textarea|select|input)$/u.test(element.localName) &&
  !(element.localName === "input" && element.matches("[type=submit i]"));

export interface RageClickOptions {
  nodeOf: (id: number) => Node | undefined;
  sessionUrl: (now?: boolean) => string | null;
  settings: Settings;
}

/** Tell the page when a visitor clicks an element again and again. */
export const rageClicks = ({
  nodeOf,
  sessionUrl,
  settings,
}: RageClickOptions) => {
  const ignored = [
    ".fs-ignore-rage-clicks",
    ...settings.behaviorBlocks
      .filter(({ signals }) => signals.includes(rageSignal))
      .map(({ selector }) => selector),
  ].flatMap((selector) => [selector, `${selector} *`]);
  let clicks: number[] = [];
  let threshold = usualThreshold;
  let changedAt = 0;

  const count = (node: Node) => {
    const element = isElement(node) ? node : parentElement(node);
    if (
      !element ||
      ignored.some((selector) => matches(element, selector)) ||
      isField(element)
    ) {
      return;
    }
    const now = Date.now();
    clicks = [...clicks.filter((time) => time >= now - period), now];
    if (changedAt < now - period) {
      threshold = usualThreshold;
    }
    if (clicks.length < threshold) {
      return;
    }
    const detail = {
      eventEndTimeStamp: now,
      eventReplayUrlAtCurrentTime: sessionUrl(true),
      eventReplayUrlAtStart: sessionUrl(),
      eventStartTimeStamp: clicks[0],
    };
    threshold = usualThreshold;
    clicks = [];
    setTimeout(() => {
      node.dispatchEvent(
        new CustomEvent("fullstory/rageclick", {
          bubbles: true,
          cancelable: true,
          detail,
        })
      );
    }, 0);
  };

  return ({ Args, FId, Kind }: RecordedEvent) => {
    if (changing.has(Kind) && threshold !== changingThreshold) {
      threshold = changingThreshold;
      changedAt = Date.now();
    } else if (Kind === kinds.click && !FId) {
      const node = nodeOf(Number(Args[0]));
      if (node) {
        count(node);
      }
    }
  };
};
