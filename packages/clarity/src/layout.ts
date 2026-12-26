import { memberOf } from "@ownside/core/forms";
import { wrapMethod } from "@ownside/replay/patch";

import { createCapture } from "./capture.js";
import type { Clock } from "./clock.js";
import { Fault, Kind } from "./codes.js";
import { createTimer, isFailure } from "./context.js";
import type { Context } from "./context.js";
import { compactTokens, encodeNode } from "./encode.js";
import type { Checksums } from "./encode.js";
import { frameDocument, isDocument, isFrame, isShadowRoot } from "./nodes.js";
import type { Regions } from "./regions.js";
import type { createRules } from "./rules.js";
import type { Steps } from "./scheduler.js";
import type { Sheets } from "./sheets.js";
import { createThrottle } from "./throttle.js";
import type { Change } from "./throttle.js";
import { Source } from "./tree.js";
import type { SourceCode, Tree } from "./tree.js";

type View = Window & typeof globalThis;
interface Work {
  process?: () => Steps;
}
interface Parts {
  activity: Activity;
  checksums: Checksums;
  /** Attach interaction listeners to a document or shadow root. */
  observeRoot: (root: Document | ShadowRoot, until: AbortSignal) => void;
  regions: Regions;
  rules: ReturnType<typeof createRules>;
  sheets: Sheets;
  tree: Tree;
}

const settleDelay = 33;
const attention = 3000;
const ignoredAttributes = new Set([
  "data-google-query-id",
  "data-load-complete",
  "data-google-container-id",
]);

/** Treat DOM changes as caused by the visitor for a moment after any input. */
export const createActivity = (clock: Clock) => {
  let until = 0;
  return {
    attend() {
      until = clock() + attention;
    },
    until: () => until,
  };
};
export type Activity = ReturnType<typeof createActivity>;

/** Record the page structure, then every change to it. */
export const createLayout = (context: Context, parts: Parts) => {
  const { baseline, clock, emit, fault, measure, scheduler } = context;
  const { settings, signal, tally } = context;
  const { activity, checksums, observeRoot, regions, rules, sheets, tree } =
    parts;
  const throttle = createThrottle(tree, tally);
  const observed = new Map<Node, AbortController>();
  const elements = new Set<string>();
  const patched = new WeakSet<View>();
  const heldTimer = createTimer(signal);
  const touchedTimer = createTimer(signal);
  const touched = new Set<Node>();
  let batches: { changes: Change[]; time: number }[] = [];
  let clusters: [start: number, duration: number][] = [];
  // Processing needs collect, so it is filled in below.
  const work: Work = {};
  let newElements: string[] = [];
  let size: { height: number; width: number } | undefined;

  const measurePage = () => {
    const boxes = [document.body, document.documentElement].filter(
      (element) => element !== null
    );
    const width = Math.max(
      ...boxes.flatMap((box) => [
        box.clientWidth,
        box.scrollWidth,
        box.offsetWidth,
      ])
    );
    const height = Math.max(
      ...boxes.flatMap((box) => [
        box.clientHeight,
        box.scrollHeight,
        box.offsetHeight,
      ])
    );
    if (size?.width !== width || size.height !== height) {
      size = { height, width };
      baseline.update(Kind.Page, width, height, clock());
      emit([clock(), Kind.Page, width, height]);
    }
  };

  const sendElements = () => {
    const names = newElements;
    newElements = [];
    for (const name of names) {
      emit([clock(), Kind.CustomElement, name]);
    }
  };
  const nameElement = (name: string) => {
    if (!elements.has(name)) {
      elements.add(name);
      newElements.push(name);
      scheduler.soon(sendElements);
    }
  };
  const collect = (changes: Change[]) => {
    const time = clock();
    const last = clusters.at(-1);
    if (last && time - last[0] <= 100) {
      last[1] = time - last[0];
    } else {
      clusters.push([time, 0]);
    }
    batches.push({ changes, time });
    if (!work.process) {
      return;
    }
    scheduler.run(work.process, () => {
      setTimeout(() => {
        if (!signal.aborted) {
          measure(measurePage);
        }
      }, 0);
      measure(regions.flush);
    });
  };
  const touch = (node: Node | null | undefined) => {
    // A page can keep a wrapped method after recording has ended.
    if (!node || signal.aborted) {
      return;
    }
    touched.add(node);
    touchedTimer.set(settleDelay, () => {
      const nodes = [...touched];
      touched.clear();
      for (const target of nodes) {
        const root = target.nodeType === Node.DOCUMENT_FRAGMENT_NODE;
        if (!(root && tree.has(target))) {
          collect([
            {
              addedNodes: root ? [target] : [],
              attributeName: null,
              removedNodes: [],
              target,
              type: root ? "childList" : "characterData",
            },
          ]);
        }
      }
    });
  };

  /** Rules added by script and new shadow roots raise no mutation. */
  const patch = (view: View | null) => {
    if (!view || patched.has(view)) {
      return;
    }
    patched.add(view);
    const {
      CSSMediaRule: MediaRule,
      CSSStyleSheet: Sheet,
      Element: Base,
    } = view;
    const restore = [
      wrapMethod(
        Sheet.prototype,
        "insertRule",
        (original) =>
          function insertRule(this: CSSStyleSheet, ...args) {
            touch(this.ownerNode);
            return original.apply(this, args);
          }
      ),
      wrapMethod(
        Sheet.prototype,
        "deleteRule",
        (original) =>
          function deleteRule(this: CSSStyleSheet, ...args) {
            touch(this.ownerNode);
            return original.apply(this, args);
          }
      ),
      wrapMethod(
        MediaRule.prototype,
        "insertRule",
        (original) =>
          function insertRule(this: CSSMediaRule, ...args) {
            touch(this.parentStyleSheet?.ownerNode);
            return original.apply(this, args);
          }
      ),
      wrapMethod(
        MediaRule.prototype,
        "deleteRule",
        (original) =>
          function deleteRule(this: CSSMediaRule, ...args) {
            touch(this.parentStyleSheet?.ownerNode);
            return original.apply(this, args);
          }
      ),
      wrapMethod(
        Base.prototype,
        "attachShadow",
        (original) =>
          function attachShadow(this: Element, ...args) {
            const root = original.apply(this, args);
            touch(root);
            return root;
          }
      ),
    ];
    signal.addEventListener("abort", () => {
      for (const undo of restore) {
        undo();
      }
    });
  };

  const observe = (root: Document | ShadowRoot) => {
    if (tree.has(root) || observed.has(root)) {
      return;
    }
    const lifetime = new AbortController();
    const until = AbortSignal.any([signal, lifetime.signal]);
    observed.set(root, lifetime);
    try {
      const observer = new MutationObserver((records) =>
        measure(() =>
          collect(
            records.map((record) => ({
              addedNodes: [...record.addedNodes],
              attributeName: record.attributeName,
              removedNodes: [...record.removedNodes],
              target: record.target,
              type: record.type,
            }))
          )
        )
      );
      observer.observe(root, {
        attributes: true,
        characterData: true,
        childList: true,
        subtree: true,
      });
      until.addEventListener("abort", () => observer.disconnect());
      if (isDocument(root)) {
        patch(root.defaultView);
      }
    } catch (error) {
      fault(
        Fault.AttachObserver,
        0,
        isFailure(error) ? { name: error.name } : {}
      );
    }
    observeRoot(root, until);
  };
  tree.onForget = (node) => {
    const content = isFrame(node) ? frameDocument(node) : undefined;
    for (const key of [node, content]) {
      if (key) {
        observed.get(key)?.abort();
        observed.delete(key);
      }
    }
  };

  const visit = createCapture(context, {
    collect,
    nameElement,
    observe,
    regions,
    rules,
    sheets,
    tree,
  });

  // Clarity numbers nodes level by level.
  const traverse = function* traverse(
    root: Node,
    source: SourceCode,
    time: number
  ): Steps {
    const queue = [root];
    // The queue grows while the loop runs.
    for (const node of queue) {
      queue.push(...memberOf(node, "childNodes"));
      yield;
      const content = visit(node, source, time);
      if (content) {
        queue.push(content);
      }
    }
  };

  const send = function* send(kind: number, time: number): Steps {
    const records = tree.takeChanges();
    if (!records.length) {
      return;
    }
    const tokens: (number | string)[] = [];
    for (const record of records) {
      yield;
      tokens.push(...encodeNode(tree, record));
      if (record.active) {
        checksums(record.checksum, record.id, record.data.value);
      }
    }
    if (kind === Kind.Mutation) {
      baseline.active(time);
    }
    emit([time, kind, ...compactTokens(tokens)], !settings.lean);
  };

  const removeAll = function* removeAll(
    time: number,
    nodes: readonly Node[] = []
  ): Steps {
    for (const node of nodes) {
      yield;
      visit(node, Source.Removed, time);
    }
  };
  const apply = function* apply(
    change: Change,
    now: number,
    time: number
  ): Steps {
    yield;
    const { attributeName, target } = change;
    if (settings.throttleDom) {
      const { removed, wait } = throttle.check(
        change,
        now,
        time,
        activity.until()
      );
      yield* removeAll(time, removed);
      if (wait) {
        return;
      }
    }
    // Selectors do not reach into shadow roots, so each root needs its own scan.
    // An added node can have moved on to another root.
    const owner = memberOf(target, "ownerDocument");
    const roots = new Set(
      [target, ...change.addedNodes]
        .map((node) => memberOf(node, "getRootNode").call(node))
        .filter(isShadowRoot)
    );
    for (const root of [...(owner ? [owner] : []), ...roots]) {
      rules.scan(root);
    }
    if (change.type === "attributes") {
      if (!ignoredAttributes.has(attributeName ?? "")) {
        visit(target, Source.Attributes, time);
      }
    } else if (change.type === "characterData") {
      visit(target, Source.Text, time);
    } else {
      for (const node of change.addedNodes) {
        yield* traverse(node, Source.Added, time);
      }
      yield* removeAll(time, change.removedNodes);
    }
  };
  const processChanges = function* processChanges(): Steps {
    while (batches.length) {
      const [batch] = batches.splice(0, 1);
      if (batch) {
        const now = clock();
        for (const change of batch.changes) {
          yield* apply(change, now, batch.time);
        }
        yield* send(Kind.Mutation, batch.time);
      }
    }
    const held = [...throttle.held];
    for (const [key, { change, time }] of held) {
      throttle.held.delete(key);
      yield* apply(change, clock(), time);
    }
    if (throttle.held.size) {
      heldTimer.set(settleDelay, () => {
        scheduler.run(processChanges, () => {
          // Held changes do not affect the page size.
        });
      });
    } else if (held.length) {
      yield* send(Kind.Mutation, clock());
    }
    throttle.prune(clock());
  };

  work.process = processChanges;

  const discoverPage = function* discoverPage(): Steps {
    const time = clock();
    yield* traverse(document, Source.Discover, time);
    sheets.inspect(document, time);
    yield* send(Kind.Discover, time);
  };

  signal.addEventListener("abort", () => {
    batches = [];
    touched.clear();
  });

  return {
    discover(ready: () => void) {
      scheduler.run(discoverPage, () => {
        measure(measurePage);
        measure(regions.flush);
        ready();
      });
    },
    measurePage,
    nameElement,
    patch,
    /** The start and length of each burst of DOM changes since the last upload. */
    takeClusters() {
      const taken = clusters;
      clusters = [];
      return taken;
    },
  };
};
export type Layout = ReturnType<typeof createLayout>;
