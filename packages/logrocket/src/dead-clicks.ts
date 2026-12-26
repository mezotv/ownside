import { wrapMethod } from "@ownside/replay/patch";

import type { RecordedEvent } from "./encoder.js";
import { arrayOf, member, stringOf } from "./items.js";
import type { Items } from "./items.js";
import type { MessageName } from "./schema.js";
import type { EventObserver, Sink } from "./sink.js";

/** Events that show that a click did something. */
const effects = new Set<MessageName>([
  "browser.AdoptedStyleSheetsEvent",
  "browser.BatchStyleChangeEvent",
  "browser.ConstructedStyleSheetEvent",
  "browser.InputEvent",
  "browser.NavigationEvent",
  "browser.NodeChangeEvent",
  "browser.NodeInitEvent",
  "browser.ScrollEvent",
  "browser.StyleChangeEvent",
  "browser.StyleContents",
  "browser.TriggerDialogElement",
  "browser.TriggerPopoverElement",
]);
const fields = new Set(["input", "select", "textarea"]);

const isFieldFocus = ({ data, type }: RecordedEvent) =>
  type === "browser.MouseEvent" &&
  data.eventType === "FOCUS" &&
  fields.has(stringOf(member(arrayOf(data.nodePath)[0], "nodeName")) ?? "");
const isResource = ({ data, type }: RecordedEvent) =>
  type.startsWith("network.Re") &&
  String(data.reqId ?? "").startsWith("resource-");

export interface ClickRecord {
  data: Items;
  seqID: number;
  time: number;
}

/** Report clicks that change nothing on the page. */
export const createDeadClicks = (
  sink: Sink,
  timeout: number,
  signal: AbortSignal
) => {
  let clicks: { click?: ClickRecord; id: number }[] = [];
  let pressed: number | undefined;
  let newTabTouch: number | undefined;
  const reset = () => {
    clicks = [];
    pressed = undefined;
    newTabTouch = undefined;
  };
  signal.addEventListener(
    "abort",
    wrapMethod(
      window,
      "open",
      (original) =>
        function open(this: Window, ...args) {
          reset();
          return original.apply(this, args);
        }
    ),
    { once: true }
  );
  const observer: EventObserver = {
    isReady: () => true,
    observe(event) {
      if (event.type === "browser.DeadClick" || isResource(event)) {
        return;
      }
      const isDead = ({ click }: (typeof clicks)[number]) =>
        click !== undefined && click.time < event.time - timeout;
      const last = clicks.findLastIndex(isDead);
      const expired = clicks.slice(0, last + 1);
      clicks = clicks.slice(last + 1);
      for (const { click } of expired) {
        if (click && isDead({ click, id: 0 })) {
          const { data, seqID, time } = click;
          sink.add(
            "browser.DeadClick",
            () => ({
              clickSeqID: seqID,
              componentTree: data.componentTree,
              href: data.url,
              nodePath: data.nodePath,
              text: data.text,
            }),
            { time }
          );
        }
      }
      if (effects.has(event.type) || isFieldFocus(event)) {
        reset();
      }
    },
  };
  return {
    /** Describe a click once it is recorded. */
    describe(id: number, click: ClickRecord) {
      const entry = clicks.find((candidate) => candidate.id === id);
      if (entry) {
        entry.click = click;
      }
    },
    isNewTabTouch: (nodeID: number) => nodeID === newTabTouch,
    isPressed: (nodeID: number) => nodeID === pressed,
    observer,
    press(nodeID: number) {
      pressed = nodeID;
    },
    register(id: number) {
      clicks.push({ id });
      pressed = undefined;
      newTabTouch = undefined;
    },
    reset,
    touchNewTab(nodeID: number) {
      newTabTouch = nodeID;
    },
  };
};
export type DeadClicks = ReturnType<typeof createDeadClicks>;
