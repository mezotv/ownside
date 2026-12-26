import { later } from "@ownside/core/client";
import type { Fields } from "@ownside/core/values";

import { describeElement, eventElement, fingerprint } from "./describe.js";
import { invitesRepeats } from "./steppers.js";

const controls = [
  "button",
  "textarea",
  "input",
  "select",
  "a",
  ...[
    "button",
    "link",
    "tab",
    "checkbox",
    "radio",
    "switch",
    "menuitem",
    "menuitemcheckbox",
    "menuitemradio",
    "option",
    "slider",
    "spinbutton",
    "scrollbar",
  ].map((role) => `[role="${role}"]`),
].join(",");
const period = 1000;
const nearby = 50;
const enough = 3;

interface Click {
  at: number;
  /** Clicks on the page itself have no element to compare. */
  element: Element;
  x: number;
  y: number;
}
interface Burst {
  clicks: Click[];
  first: Click;
  report?: { at: number; data: Fields };
  total: number;
}

const isPage = (element: Element) => ["BODY", "HTML"].includes(element.tagName);
const belongs = (burst: Burst, click: Click) => {
  const [seed = burst.first] = burst.clicks;
  const isSame =
    burst.first.element === click.element && !isPage(click.element);
  return (
    isSame || (seed.x - click.x) ** 2 + (seed.y - click.y) ** 2 <= nearby ** 2
  );
};
const timeOf = ({ timeStamp }: Event) =>
  timeStamp > 0 ? Math.round(performance.timeOrigin + timeStamp) : Date.now();

/** Notice three clicks on the same place within a second. */
export const watchRage = (
  signal: AbortSignal,
  /** Whether the site hides all text that no class shows. */
  scrambled: boolean,
  onRage: (data: Fields, since: number) => void
) => {
  let burst: Burst | undefined;
  let cancel: (() => void) | undefined;
  const finish = () => {
    cancel?.();
    const { report, total } = burst ?? {};
    burst = undefined;
    if (report) {
      onRage({ totalClicks: total, ...report.data }, report.at);
    }
  };
  const count = (current: Burst, click: Click) => {
    if (current.report) {
      current.total += 1;
      return;
    }
    current.clicks = [...current.clicks, click].filter(
      ({ at }) => click.at - at <= period
    );
    const [first] = current.clicks;
    if (first && current.clicks.length >= enough) {
      current.total = current.clicks.length;
      current.report = {
        at: first.at,
        data: {
          c: { x: first.x, y: first.y },
          e: describeElement(first.element, scrambled),
          f: fingerprint(first.element, document, scrambled),
        },
      };
    }
  };
  return (event: MouseEvent) => {
    const start = eventElement(event);
    if (!start) {
      return;
    }
    if (burst && invitesRepeats(event.composedPath())) {
      finish();
      return;
    }
    const click: Click = {
      at: timeOf(event),
      element: start.closest(controls) ?? start,
      x: event.clientX,
      y: event.clientY,
    };
    if (burst && !belongs(burst, click)) {
      finish();
    }
    burst ??= { clicks: [], first: click, total: 0 };
    count(burst, click);
    cancel?.();
    cancel = later(signal, period, finish);
  };
};
