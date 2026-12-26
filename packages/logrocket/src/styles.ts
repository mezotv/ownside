import { later } from "@ownside/core/client";
import { isTag } from "@ownside/replay/dom";
import { observeSetter, wrapMethod } from "@ownside/replay/patch";

import type { ImageBudget } from "./image-budget.js";
import { guarded } from "./items.js";
import type { Items } from "./items.js";
import type { Mirror } from "./mirror.js";
import { observeAdoption } from "./sheets.js";
import type { SheetIds } from "./sheets.js";
import type { Sink } from "./sink.js";

const batchDelay = 250;
const waitDelay = 100;
const longestWait = 1500;
const mostWaiting = 10_000;

interface WaitingChange {
  data: Items;
  /** The first record of a new style element already contains this change. */
  isInSnapshot: boolean;
  time: number;
}
interface StyleOptions {
  cookies: Items;
  images: ImageBudget;
  mirror: Mirror;
  sheets: SheetIds;
  signal: AbortSignal;
  sink: Sink;
}

/** Record style changes that scripts make without touching the document. */
export const createStyles = ({
  cookies,
  images,
  mirror,
  sheets,
  signal,
  sink,
}: StyleOptions) => {
  const recorded = new WeakSet<Element>(document.querySelectorAll("style"));
  const waiting = new Map<CSSStyleSheet, WaitingChange[]>();
  const stops: (() => void)[] = [];
  let batch: { data: Items; time: number | undefined }[] = [];
  let cancelBatch: (() => void) | undefined;
  let isPolling = false;
  let isStopped = false;
  let hasWarned = false;

  const stop = () => {
    for (const restore of stops.splice(0)) {
      restore();
    }
    waiting.clear();
  };
  const flush = () => {
    cancelBatch?.();
    cancelBatch = undefined;
    const changes = batch;
    batch = [];
    for (let start = 0; start < changes.length;) {
      const time = changes[start]?.time;
      const next = changes.findIndex(
        (change, index) => index > start && change.time !== time
      );
      const end = next === -1 ? changes.length : next;
      const group = changes.slice(start, end).map(({ data }) => data);
      sink.add(
        "browser.BatchStyleChangeEvent",
        () => ({ cacheCookies: cookies, changes: group }),
        { time }
      );
      images.reset();
      start = end;
    }
  };
  const idsOf = (sheet: CSSStyleSheet) => ({
    nodeId: mirror.idOf(sheet.ownerNode),
    sheetId: sheets.of(sheet),
  });
  const add = (data: Items, ids: ReturnType<typeof idsOf>, time?: number) => {
    batch.push({ data: { ...data, ...ids }, time });
    cancelBatch ??= later(signal, batchDelay, flush);
  };
  const release = (sheet: CSSStyleSheet, ids: ReturnType<typeof idsOf>) => {
    let end: number | undefined;
    const changes = waiting.get(sheet) ?? [];
    waiting.delete(sheet);
    for (const { data, isInSnapshot, time } of changes) {
      if (isInSnapshot && ids.nodeId && !ids.sheetId && !sheet.disabled) {
        continue;
      }
      if (end === undefined || time >= end) {
        end = time + batchDelay;
      }
      add(data, ids, end);
    }
  };
  const expire = (sheet: CSSStyleSheet) => {
    const changes = waiting.get(sheet);
    if (!changes) {
      return;
    }
    const oldest = Date.now() - longestWait;
    const kept = changes.filter(({ time }) => time >= oldest);
    if (kept.length < changes.length && !hasWarned) {
      hasWarned = true;
      console.warn(
        "LogRocket: Timed out waiting for mirror metadata on queued style changes. Styles may be missing from replay."
      );
    }
    if (kept.length > 0) {
      waiting.set(sheet, kept);
    } else {
      waiting.delete(sheet);
    }
  };
  const poll = () => {
    if (isPolling || waiting.size === 0) {
      return;
    }
    isPolling = true;
    later(signal, waitDelay, () => {
      isPolling = false;
      for (const sheet of waiting.keys()) {
        const ids = idsOf(sheet);
        if (ids.nodeId || ids.sheetId) {
          release(sheet, ids);
        } else {
          expire(sheet);
        }
      }
      poll();
    });
  };
  const wait = (sheet: CSSStyleSheet, data: Items) => {
    expire(sheet);
    const count = [...waiting.values()].reduce(
      (sum, { length }) => sum + length,
      0
    );
    if (count >= mostWaiting) {
      isStopped = true;
      flush();
      console.warn(
        "LogRocket: too many style changes are waiting. Styles are no longer recorded."
      );
      stop();
      return;
    }
    const owner = sheet.ownerNode;
    const changes = waiting.get(sheet) ?? [];
    changes.push({
      data,
      isInSnapshot:
        owner !== null && isTag(owner, "style") && !recorded.has(owner),
      time: Date.now(),
    });
    waiting.set(sheet, changes);
    poll();
  };
  const note = (sheet: CSSStyleSheet, data: Items) =>
    guarded(() => {
      if (isStopped) {
        return;
      }
      const ids = idsOf(sheet);
      const owner = sheet.ownerNode;
      if (owner && isTag(owner, "style") && ids.nodeId) {
        recorded.add(owner);
      }
      if (ids.nodeId || ids.sheetId) {
        release(sheet, ids);
        add(data, ids);
      } else {
        wait(sheet, data);
      }
    });
  const noteContents = (sheet: CSSStyleSheet) =>
    note(sheet, {
      eventType: "REPLACE",
      sheetContents: images.css(sheets.read(sheet) ?? ""),
    });
  const noteDeclaration = (
    { parentRule }: CSSStyleDeclaration,
    data: (ruleIndex: number) => Items
  ) => {
    const sheet = parentRule?.parentStyleSheet;
    if (parentRule && sheet) {
      note(sheet, data([...sheet.cssRules].indexOf(parentRule)));
    }
  };

  const captureSheet = (
    sheet: CSSStyleSheet,
    seen: Set<CSSStyleSheet> | undefined
  ) => {
    const known = sheets.of(sheet);
    if (known !== undefined && (!seen || seen.has(sheet))) {
      return known;
    }
    const id = sheets.assign(sheet);
    seen?.add(sheet);
    const text = sheets.read(sheet);
    if (text === undefined) {
      return;
    }
    const sheetContents = images.cssAlone(text);
    sink.add("browser.ConstructedStyleSheetEvent", () => ({
      cacheCookies: cookies,
      sheetContents,
      sheetId: id,
    }));
    waiting.delete(sheet);
    return id;
  };
  /** A set of seen sheets asks for the contents of each sheet once more. */
  const adopt = (root: Document | ShadowRoot, seen?: Set<CSSStyleSheet>) =>
    guarded(() => {
      const nodeId = mirror.idOf(root);
      if (!nodeId) {
        return;
      }
      const sheetIds = root.adoptedStyleSheets
        .map((sheet) => captureSheet(sheet, seen))
        .filter((id) => id !== undefined);
      sink.add("browser.AdoptedStyleSheetsEvent", () => ({ nodeId, sheetIds }));
    });

  const observeSheets = () => {
    const { prototype } = CSSStyleSheet;
    stops.push(
      wrapMethod(
        prototype,
        "replace",
        (original) =>
          async function replace(this: CSSStyleSheet, text) {
            const result = await original.call(this, text);
            noteContents(this);
            return result;
          }
      ),
      wrapMethod(
        prototype,
        "replaceSync",
        (original) =>
          function replaceSync(this: CSSStyleSheet, text) {
            original.call(this, text);
            noteContents(this);
          }
      ),
      wrapMethod(
        prototype,
        "insertRule",
        (original) =>
          function insertRule(this: CSSStyleSheet, ruleText, ruleIndex = 0) {
            const result = original.call(this, ruleText, ruleIndex);
            sheets.register(guarded(() => this.cssRules[ruleIndex]));
            note(this, {
              eventType: "INSERT_RULE",
              ruleIndex,
              ruleText: images.css(ruleText),
            });
            return result;
          }
      ),
      wrapMethod(
        prototype,
        "deleteRule",
        (original) =>
          function deleteRule(this: CSSStyleSheet, ruleIndex) {
            original.call(this, ruleIndex);
            note(this, { eventType: "DELETE_RULE", ruleIndex });
          }
      ),
      observeSetter(prototype, "disabled", (sheet, disabled) => {
        const sheetId = sheets.of(sheet);
        if (sheetId) {
          sink.add("browser.StyleSheetDisabledEvent", () => ({
            disabled,
            sheetId,
          }));
        }
      })
    );
  };
  const observeDeclarations = () => {
    const { prototype } = CSSStyleDeclaration;
    stops.push(
      wrapMethod(
        prototype,
        "setProperty",
        (original) =>
          function setProperty(
            this: CSSStyleDeclaration,
            propertyName,
            value,
            priority
          ) {
            original.call(this, propertyName, value, priority);
            noteDeclaration(this, (ruleIndex) => ({
              eventType: "SET_PROPERTY",
              priority,
              propertyName,
              propertyValue: images.css(value ?? ""),
              ruleIndex,
            }));
          }
      ),
      wrapMethod(
        prototype,
        "removeProperty",
        (original) =>
          function removeProperty(this: CSSStyleDeclaration, propertyName) {
            const result = original.call(this, propertyName);
            noteDeclaration(this, (ruleIndex) => ({
              eventType: "REMOVE_PROPERTY",
              propertyName,
              ruleIndex,
            }));
            return result;
          }
      )
    );
  };
  const observeGroups = () => {
    const { prototype } = CSSGroupingRule;
    stops.push(
      wrapMethod(
        prototype,
        "insertRule",
        (original) =>
          function insertRule(this: CSSGroupingRule, ruleText, ruleIndex = 0) {
            const result = original.call(this, ruleText, ruleIndex);
            const parentGroupId = sheets.groupOf(this);
            if (parentGroupId && this.parentStyleSheet) {
              sheets.register(guarded(() => this.cssRules[ruleIndex]));
              note(this.parentStyleSheet, {
                eventType: "INSERT_RULE",
                parentGroupId,
                ruleIndex,
                ruleText: images.css(ruleText),
              });
            }
            return result;
          }
      ),
      wrapMethod(
        prototype,
        "deleteRule",
        (original) =>
          function deleteRule(this: CSSGroupingRule, ruleIndex) {
            original.call(this, ruleIndex);
            const parentGroupId = sheets.groupOf(this);
            if (parentGroupId && this.parentStyleSheet) {
              note(this.parentStyleSheet, {
                eventType: "DELETE_RULE",
                parentGroupId,
                ruleIndex,
              });
            }
          }
      )
    );
  };
  return {
    adopt,
    flush,
    start() {
      observeSheets();
      observeDeclarations();
      if ("CSSGroupingRule" in window) {
        observeGroups();
      }
      stops.push(
        observeAdoption(Document.prototype, (root) => adopt(root)),
        observeAdoption(ShadowRoot.prototype, (root) => adopt(root))
      );
      signal.addEventListener("abort", stop, { once: true });
    },
  };
};
export type Styles = ReturnType<typeof createStyles>;
