import { later } from "@ownside/core/client";
import { memberOf } from "@ownside/core/forms";
import { isDocument, isShadowRoot, isTag } from "@ownside/replay/dom";
import { wrapMethod } from "@ownside/replay/patch";

import { createAnimations } from "./animations.js";
import type { Assets } from "./assets.js";
import type { Cacheable } from "./cacheable.js";
import type { CustomStates } from "./custom-states.js";
import { isElement, shadowOf } from "./dom.js";
import type { ImageBudget } from "./image-budget.js";
import { guarded, inspect, isMethod, isString, member } from "./items.js";
import type { Items } from "./items.js";
import { createMasking, fixedSize, hiddenStyle } from "./masking.js";
import type { Mirror } from "./mirror.js";
import { createMutationReader } from "./mutations.js";
import type { Settings } from "./options.js";
import { createSerializer, statesAttribute } from "./serialize.js";
import type { SheetIds } from "./sheets.js";
import type { Sink } from "./sink.js";
import type { Styles } from "./styles.js";

const baseDelay = 250;
const longestDelay = 1000;
const freeBytes = 10_000_000;
export const defaultSvgInterval = 500;
const svgNamespace = "http://www.w3.org/2000/svg";
const watched = {
  attributeOldValue: true,
  attributes: true,
  characterData: true,
  characterDataOldValue: true,
  childList: true,
  subtree: true,
};
/** Marks of the synthetic shadow roots of Lightning Web Components. */
const syntheticKeys = [
  "$$OwnerKey$$",
  "$$HostElementKey$$",
  "$$ShadowedNodeKey$$",
];

type Root = Document | ShadowRoot;
export interface TreeOptions {
  assets: Assets;
  cacheable: Cacheable;
  cookies: Items;
  images: ImageBudget;
  isSnapshot: boolean;
  mirror: Mirror;
  onAdded: (node: Node) => void;
  onFrame: (frame: HTMLIFrameElement) => void;
  /** Listen to a shadow root, whose events do not leave it. */
  onShadow: (root: ShadowRoot) => void;
  /** Synthetic shadow roots only report scrolling. */
  onSyntheticShadow: (root: ShadowRoot) => void;
  settings: Settings;
  sheets: SheetIds;
  signal: AbortSignal;
  sink: Sink;
  states: CustomStates | undefined;
  styles: Styles;
  svgInterval: () => number;
  waitingBytes: () => number;
}

export const baseAddress = (baseHref: string | undefined) =>
  baseHref ??
  document.querySelector("base")?.href ??
  `${location.origin}${location.pathname}`;
const isLocalPage = () =>
  ["127.0.0.1", "localhost"].includes(location.hostname) ||
  location.hostname.split(".").at(-1) === "test" ||
  location.protocol === "file:";
/** Zone.js and some pages replace the observer. The original costs them nothing. */
const observerClass = () => {
  const page = inspect(window);
  const symbol = member(member(page, "Zone"), "__symbol__");
  let name: string | undefined;
  if (isMethod(symbol)) {
    // SAFETY: Zone.js names the original of a global with this function.
    const read = symbol as (key: string) => string;
    name = guarded(() => read("MutationObserver"));
  }
  // SAFETY: Both names only ever hold the native constructor.
  const natives = page as Record<string, typeof MutationObserver | undefined>;
  return (
    (isString(name) ? natives[name] : undefined) ??
    natives._lrMutationObserver ??
    MutationObserver
  );
};

/** Record the document and everything that changes in it. */
export const recordTree = ({
  assets,
  cacheable,
  cookies,
  images,
  isSnapshot,
  mirror,
  onAdded,
  onFrame,
  onShadow,
  onSyntheticShadow,
  settings,
  sheets,
  signal,
  sink,
  states,
  styles,
  svgInterval,
  waitingBytes,
}: TreeOptions) => {
  const { dom } = settings;
  const baseHref = baseAddress(dom.baseHref);
  const readsLinks = dom.baseHref === undefined && isLocalPage();
  const masking = createMasking(dom);
  const synthetic = new WeakSet<ShadowRoot>();
  const seenSheets = isSnapshot ? new Set<CSSStyleSheet>() : undefined;
  let isFirst = isSnapshot;
  let hosts: Element[] = [];
  let contents: (() => void)[] = [];
  let records: MutationRecord[] = [];
  let svgRecords: MutationRecord[] = [];
  let lastSvgTime = 0;
  let hasWarnedSynthetic = false;

  const reportAttributes = (
    element: Element,
    attributes: Items,
    removedAttributes: string[] = [],
    time?: number
  ) => {
    const nodeId = mirror.idOf(element);
    if (!nodeId) {
      return;
    }
    sink.add(
      "browser.NodeChangeEvent",
      () => ({
        addedOrMoved: [],
        attributes: [{ attributes, nodeId, removedAttributes }],
        baseHref,
        cacheCookies: cookies,
        canSkipAssetCache: true,
        removed: [],
        text: [],
        version: 2,
      }),
      { time }
    );
  };
  const visibleStyle = (element: Element, style: string) =>
    mirror.get(element)?.isTainted ? hiddenStyle(style) : style;
  const serializer = createSerializer({
    animations: dom.disableWebAnimations
      ? undefined
      : createAnimations(
          (element, style) => {
            if (!signal.aborted) {
              reportAttributes(element, {
                style: images.css(visibleStyle(element, style)),
              });
              images.reset();
            }
          },
          (message) => sink.log("warn", message)
        ),
    assets,
    baseHref,
    cacheable,
    images,
    masking,
    mirror,
    onImageLoad(image) {
      image.addEventListener(
        "load",
        () =>
          reportAttributes(image, {
            style: fixedSize(
              image,
              visibleStyle(image, image.getAttribute("style") ?? "")
            ),
          }),
        { signal }
      );
    },
    states,
  });
  const recordSheet = (
    element: HTMLLinkElement | HTMLStyleElement,
    nodeId: number,
    name: "localContents" | "snapshot"
  ) =>
    guarded(() => {
      const { sheet } = element;
      const text = sheet && !sheet.disabled ? sheets.read(sheet) : undefined;
      if (text === undefined) {
        return;
      }
      const rules = images.css(text);
      sink.add(
        "browser.StyleContents",
        () => ({
          cacheCookies: cookies,
          canSkipAssetCache: false,
          href: isTag(element, "link") ? element.href : undefined,
          [name]: rules,
          nodeId,
        }),
        { size: rules.length }
      );
      images.reset();
    });
  const hooks = {
    onHost: (element: Element) => hosts.push(element),
    onNode(node: Node, id: number) {
      if (
        (isDocument(node) || isShadowRoot(node)) &&
        node.adoptedStyleSheets.length > 0
      ) {
        contents.push(() => styles.adopt(node, seenSheets));
      } else if (isTag(node, "iframe")) {
        onFrame(node);
      } else if (isTag(node, "style") && node.sheet) {
        contents.push(() => recordSheet(node, id, "snapshot"));
      } else if (readsLinks && isTag(node, "link")) {
        if (node.sheet) {
          contents.push(() => recordSheet(node, id, "localContents"));
        } else {
          node.addEventListener(
            "load",
            () => recordSheet(node, id, "localContents"),
            { signal }
          );
        }
      }
    },
  };
  const readContents = () => {
    const tasks = contents;
    contents = [];
    for (const task of tasks) {
      task();
    }
  };
  const Observer = observerClass();
  const observer = new Observer((changes) => {
    for (const change of changes) {
      const { target, type } = change;
      if (
        type === "attributes" &&
        isElement(target) &&
        memberOf(target, "namespaceURI") === svgNamespace
      ) {
        svgRecords.push(change);
      } else {
        records.push(change);
      }
    }
  });
  const addTree = (
    type: "browser.NodeChangeEvent" | "browser.NodeInitEvent",
    data: Items
  ) => {
    const time = Date.now();
    cacheable.flush(time);
    sink.add(type, () => ({ ...data, baseHref, cacheCookies: cookies }), {
      time,
    });
  };
  const recordShadow = (host: Element, recordNested: () => void) => {
    const root = shadowOf(host);
    if (!root) {
      return;
    }
    if (syntheticKeys.some((key) => Object.hasOwn(root, key))) {
      if (!synthetic.has(root)) {
        synthetic.add(root);
        onSyntheticShadow(root);
      }
      if (!hasWarnedSynthetic) {
        hasWarnedSynthetic = true;
        sink.log(
          "warn",
          "LogRocket: elements inside the synthetic shadow DOM of Lightning Web Components cannot be recorded."
        );
      }
      return;
    }
    const parent = mirror.get(host);
    if (!parent || (mirror.get(root) && !isFirst)) {
      return;
    }
    const described = serializer.serialize(root, hooks, isFirst, host);
    images.reset();
    if (!described) {
      return;
    }
    observer.observe(root, watched);
    const time = Date.now();
    cacheable.flush(time);
    sink.add(
      "browser.ShadowInitEvent",
      () => ({
        canSkipAssetCache: true,
        parentNodeId: parent.id,
        shadowRootNode: described.data,
      }),
      { time }
    );
    recordNested();
    onShadow(root);
  };
  const recordHosts = () => {
    const found = hosts;
    hosts = [];
    for (const host of found) {
      recordShadow(host, recordHosts);
    }
  };
  const readMutations = createMutationReader({
    assets,
    hooks,
    images,
    masking,
    mirror,
    onAdded,
    serializer,
  });
  const readChanges = () => {
    const now = Date.now();
    if (svgRecords.length > 0 && now - lastSvgTime > svgInterval()) {
      lastSvgTime = now;
      records.push(...svgRecords);
      svgRecords = [];
    }
    if (records.length === 0) {
      return;
    }
    const batch = records;
    records = [];
    const changes = readMutations(batch);
    if (changes) {
      const canSkipAssetCache = !serializer.takeAssets();
      styles.flush();
      addTree("browser.NodeChangeEvent", {
        ...changes,
        canSkipAssetCache,
        version: 2,
      });
      images.reset();
    }
    recordHosts();
    readContents();
  };
  const schedule = () => {
    const excess = Math.max(0, waitingBytes() - freeBytes);
    later(signal, Math.min(baseDelay + Math.cbrt(excess), longestDelay), () => {
      guarded(readChanges);
      schedule();
    });
  };

  states?.listen(({ element, states: names, time }) =>
    reportAttributes(
      element,
      { [statesAttribute]: names.length > 0 ? JSON.stringify(names) : null },
      names.length > 0 ? [] : [statesAttribute],
      time
    )
  );
  assets.setRecording(true);
  signal.addEventListener(
    "abort",
    () => {
      observer.disconnect();
      records = [];
      svgRecords = [];
      assets.setRecording(false);
      states?.ignore();
    },
    { once: true }
  );
  const rootNode = serializer.serialize(document, hooks, isSnapshot);
  images.reset();
  if (!rootNode) {
    return;
  }
  addTree("browser.NodeInitEvent", {
    canSkipAssetCache: !serializer.takeAssets(),
    rootNode: rootNode.data,
    styleRuleIsGroupingRule: true,
  });
  readContents();
  schedule();
  observer.observe(document, watched);
  if ("attachShadow" in Element.prototype) {
    signal.addEventListener(
      "abort",
      wrapMethod(
        Element.prototype,
        "attachShadow",
        (original) =>
          function attachShadow(this: Element, init) {
            const root = original.call(this, init);
            if (init.mode === "open" && mirror.get(this)?.isTainted === false) {
              guarded(() => recordShadow(this, recordHosts));
            }
            return root;
          }
      ),
      { once: true }
    );
    recordHosts();
    readContents();
  }
  isFirst = false;
};
export type { Root };
