import { later } from "@ownside/core/client";

import { createChanges, watchTree } from "./changes.js";
import type { Clock, Mutation, RuleChange } from "./events.js";
import type { Privacy } from "./privacy.js";
import { watchBlobSheets, watchRules } from "./rules.js";
import type { RuleHooks } from "./rules.js";
import type { Stream } from "./stream.js";
import { createSheets, createTree } from "./tree.js";

export interface MirrorOptions {
  closedRoots: WeakMap<Element, ShadowRoot>;
  now: Clock;
  onRoot: (root: ShadowRoot) => void;
  privacy: Privacy;
  stream: Stream;
}

/** Describe the page once and then report every change to it. */
export const startMirror = (
  signal: AbortSignal,
  { closedRoots, now, onRoot, privacy, stream }: MirrorOptions
) => {
  const sheets = createSheets();
  let afterMutation: (() => void)[] = [];

  // Stylesheet events wait until the page has finished its current task.
  const soon = (task: () => void) => {
    later(signal, 0, task);
  };
  const reportRules =
    (name: "deleted_rule" | "inserted_rule") => (rules: RuleChange[]) =>
      soon(() => stream.append(name, { rules, ...now() }));
  const hooks: RuleHooks = {
    onAdopted: (change) =>
      soon(() =>
        stream.append("adopted_style_sheets", { ...change, ...now() })
      ),
    onDeleted: reportRules("deleted_rule"),
    onInserted: reportRules("inserted_rule"),
  };

  const tree = createTree(privacy, sheets, closedRoots);
  const watchBlob = watchBlobSheets(signal, tree, hooks);
  const changes = createChanges(tree, privacy, watchBlob);
  const observe = watchTree(signal, (root, records) => {
    const { attributes, placed, removed, texts } = changes.describe(
      root,
      records
    );
    const mutation: Mutation = now();
    if (removed.length > 0) {
      mutation.a = removed;
    }
    if (placed.length > 0) {
      mutation.b = placed;
    }
    if (attributes.length > 0) {
      mutation.c = attributes;
    }
    if (texts.length > 0) {
      mutation.d = texts;
    }
    if (mutation.a || mutation.b || mutation.c || mutation.d) {
      stream.append("mutation", mutation);
    }
    const tasks = afterMutation;
    afterMutation = [];
    for (const task of tasks) {
      task();
    }
  });
  const observeRoot = (root: ShadowRoot) => {
    observe(root);
    onRoot(root);
  };
  tree.onElement((element) => {
    watchBlob(element);
    const root = element.shadowRoot ?? closedRoots.get(element);
    if (root) {
      observeRoot(root);
    }
  });

  const page = tree.snapshot(document);
  changes.rank(document);
  observe(document);
  const stopRules = watchRules(
    tree,
    sheets,
    (task) => afterMutation.push(task),
    hooks
  );
  signal.addEventListener("abort", stopRules, { once: true });
  return { observeRoot, page };
};
export type Mirror = ReturnType<typeof startMirror>;
