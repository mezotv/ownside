import { isElement } from "@ownside/replay/dom";

import { keepSecret, privacyLevels, wasSecret } from "./blocks.js";
import type { Block } from "./blocks.js";
import { afterCall } from "./hooks.js";
import { kinds } from "./kinds.js";
import { MutationBatch } from "./mutation-batch.js";
import { isExcluded, privacyOf, visibleText } from "./nodes.js";
import type { NodeRecord } from "./nodes.js";
import type { Scope } from "./scope.js";
import { tagOf, wasHint } from "./scrub.js";

const options: MutationObserverInit = {
  attributeOldValue: true,
  attributes: true,
  characterData: true,
  characterDataOldValue: true,
  childList: true,
  subtree: true,
};
const prefixes = new Map([
  ["http://www.w3.org/1999/xlink", "xlink:"],
  ["http://www.w3.org/2000/xmlns/", "xmlns:"],
  ["http://www.w3.org/XML/1998/namespace", "xml:"],
]);

const isStyle = (node: Node | null) =>
  node !== null && isElement(node) && tagOf(node) === "style";

const readText = (
  { oldValue, target }: MutationRecord,
  record: NodeRecord,
  batch: MutationBatch
) => {
  const text = target.textContent ?? "";
  if (text === oldValue) {
    return;
  }
  if (isStyle(target.parentNode) && target.parentNode) {
    batch.refresh.add(target.parentNode);
  } else {
    batch.texts.add(record);
  }
};

/** Record how the document looks and how it changes. */
export class Mutations {
  readonly #scope: Scope;
  readonly #observer: MutationObserver;
  #onAttributes: ((record: NodeRecord) => void) | undefined;
  #pending: MutationRecord[] = [];
  #refresh: Node[] = [];
  /** Elements that got a shadow root after they were recorded. */
  readonly #hosts = new Set<Element>();
  /** Elements whose children are recorded with the next batch. */
  #later: NodeRecord[] = [];
  #started = false;

  constructor(scope: Scope) {
    this.#scope = scope;
    this.#observer = new scope.view.MutationObserver((records) => {
      this.#take(records);
    });
    scope.signal.addEventListener("abort", () => this.#observer.disconnect(), {
      once: true,
    });
  }

  observe(root: Node) {
    this.#observer.observe(root, options);
  }

  /** Another attribute can make an element load something else. */
  onAttributes(listener: (record: NodeRecord) => void) {
    this.#onAttributes = listener;
  }

  /** Describe an element again. */
  refresh(node: Node) {
    this.#refresh.push(node);
  }

  refreshAll() {
    for (const node of this.#scope.view.document.childNodes) {
      this.refresh(node);
    }
  }

  wait(record: NodeRecord) {
    this.#later.push(record);
  }

  readonly collect = () => {
    if (!this.#started) {
      this.#started = true;
      this.#start();
    }
    this.#take(this.#observer.takeRecords());
    const batch = new MutationBatch();
    const described = this.#later;
    this.#later = [];
    for (const deferred of described) {
      // The browser does not report children that were there before.
      deferred.waits = false;
      batch.parents.add(deferred);
    }
    for (const record of this.#pending) {
      this.#read(record, batch);
    }
    this.#pending = [];
    this.#tighten(batch);
    for (const node of [...this.#refresh, ...batch.refresh]) {
      this.#remove(this.#scope.tree.get(node), batch, true);
    }
    this.#refresh = [];
    this.#write(batch);
    if (described.length > 0) {
      this.#scope.record(
        kinds.deferred,
        described.map(({ id }) => id)
      );
    }
  };

  /** A rule can also start to apply because something around an element changed. */
  #tighten(batch: MutationBatch) {
    const { tree } = this.#scope;
    const seen = new Set<NodeRecord>();
    const changed = [...batch.touched, ...this.#refresh, ...this.#hosts].map(
      (node) => tree.get(node)
    );
    for (const start of [...changed, ...batch.parents]) {
      for (
        let record = start;
        record && !seen.has(record);
        record = record.parent
      ) {
        seen.add(record);
        if (!tree.isStricter(record)) {
          continue;
        }
        if (record.parent) {
          batch.refresh.add(record.node);
        } else {
          // Nothing can replace the document itself, only what is in it.
          record.masked = true;
          batch.parents.add(record);
          for (const { node } of record.children) {
            batch.refresh.add(node);
          }
        }
      }
    }
  }

  #start() {
    const { document, Element } = this.#scope.view;
    const tokens = this.#scope.tree.add(document);
    this.#scope.record(kinds.insert, [-1, -1, tokens]);
    this.#scope.tree.announce();
    this.observe(document);
    afterCall(this.#scope, Element.prototype, "attachShadow", (host) => {
      this.#hosts.add(host);
    });
  }

  #take(records: MutationRecord[]) {
    for (const record of records) {
      this.#pending.push(record);
    }
  }

  #write(batch: MutationBatch) {
    const { record, sizes, tree } = this.#scope;
    for (const parent of [...batch.parents].toSorted(
      (left, right) => left.id - right.id
    )) {
      if (tree.byId(parent.id) === parent) {
        this.#compare(parent, batch);
      }
    }
    this.#flushRemoved(batch);
    for (const [changed, name] of batch.attributes.values()) {
      if (tree.byId(changed.id) === changed) {
        this.#writeAttribute(changed, name);
      }
    }
    for (const changed of [...batch.texts].toSorted(
      (left, right) => left.id - right.id
    )) {
      // A new description of the element already has its text.
      if (tree.byId(changed.id) === changed) {
        const text = changed.node.textContent ?? "";
        record(kinds.text, [changed.id, visibleText(text, changed.parent)]);
      }
    }
    this.#writeShadows();
    for (const node of batch.touched) {
      sizes.onChange(node);
    }
    sizes.collect();
  }

  #writeAttribute(changed: NodeRecord, name: string) {
    const { record, scrub } = this.#scope;
    const { id, node } = changed;
    if (!isElement(node)) {
      return;
    }
    if (!node.hasAttribute(name)) {
      record(kinds.attribute, [id, name, null]);
      return;
    }
    const change = scrub
      .attributes(node, privacyOf(changed))
      .find(([known]) => known.toLowerCase() === name.toLowerCase());
    if (change) {
      record(kinds.attribute, [id, ...change]);
      this.#onAttributes?.(changed);
    }
  }

  #writeShadows() {
    const { record, tree } = this.#scope;
    const hosts = [...this.#hosts];
    this.#hosts.clear();
    for (const host of hosts) {
      const known = tree.get(host);
      const root = host.shadowRoot;
      if (known && root && !tree.get(root)) {
        const tokens = tree.addShadow(root, known);
        if (tokens.length > 0) {
          record(kinds.shadow, [known.id, tokens]);
          tree.announce();
        }
      }
    }
  }

  #read(change: MutationRecord, batch: MutationBatch) {
    const { tree } = this.#scope;
    const { attributeName, oldValue, target } = change;
    if (attributeName === "type" && wasSecret(oldValue) && isElement(target)) {
      keepSecret(target);
    }
    const record = tree.get(target);
    if (!record) {
      return;
    }
    batch.touched.add(change.target);
    if (change.type === "childList") {
      this.#readChildren(change, record, batch);
    } else if (change.type === "characterData") {
      readText(change, record, batch);
    } else if (isElement(change.target)) {
      this.#readAttribute(change, change.target, record, batch);
    }
  }

  #readChildren(
    change: MutationRecord,
    record: NodeRecord,
    batch: MutationBatch
  ) {
    if (isStyle(change.target)) {
      batch.refresh.add(change.target);
      return;
    }
    for (const node of change.removedNodes) {
      this.#remove(this.#scope.tree.get(node), batch);
    }
    if (change.addedNodes.length > 0) {
      batch.parents.add(record);
    }
  }

  #readAttribute(
    { attributeName, attributeNamespace, oldValue }: MutationRecord,
    element: Element,
    record: NodeRecord,
    batch: MutationBatch
  ) {
    const { tree } = this.#scope;
    if (
      element.localName === "link" &&
      attributeName === "rel" &&
      wasHint(oldValue)
    ) {
      batch.refresh.add(element);
      return;
    }
    const block = tree.blockOf(element);
    if (block.privacy > (record.block?.privacy ?? privacyLevels.none)) {
      batch.refresh.add(element);
      return;
    }
    this.#extendBlock(record, block);
    const prefix = prefixes.get(attributeNamespace ?? "") ?? "";
    const name = `${prefix}${attributeName ?? ""}`;
    if (element.getAttribute(name) !== oldValue) {
      batch.attributes.set(`${record.id} ${name}`, [record, name]);
    }
  }

  /** Rules that applied once stay in force, and others can join them. */
  #extendBlock(record: NodeRecord, block: Block) {
    const known = record.block;
    if (!known) {
      return;
    }
    const isNew = (block.watch && !known.watch) || (block.keep && !known.keep);
    record.block = {
      defer: known.defer || block.defer,
      keep: known.keep || block.keep,
      privacy: known.privacy,
      watch: known.watch || block.watch,
    };
    if (isNew) {
      this.#scope.sizes.observe(record);
    }
  }

  /** Removals next to each other share one event. */
  #remove(record: NodeRecord | undefined, batch: MutationBatch, again = false) {
    if (!record) {
      return;
    }
    const { parent } = record;
    batch.removed.push(record.id);
    this.#scope.tree.remove(record);
    if (again && parent) {
      batch.parents.add(parent);
    }
  }

  #flushRemoved(batch: MutationBatch) {
    if (batch.removed.length > 0) {
      this.#scope.record(kinds.remove, batch.removed);
      batch.removed = [];
    }
  }

  /** Bring the recorded children in line with the real ones. */
  #compare(parent: NodeRecord, batch: MutationBatch) {
    const { record, tree } = this.#scope;
    if (isExcluded(parent)) {
      return;
    }
    const nodes = [...parent.node.childNodes];
    const present = new Set<Node>(nodes);
    const gone = parent.children.filter(({ node }) => !present.has(node));
    for (const child of gone) {
      this.#remove(child, batch);
    }
    let index = 0;
    for (const node of nodes) {
      const known = tree.get(node);
      if (known && known === parent.children[index]) {
        index += 1;
        continue;
      }
      // A known node in another place moved.
      this.#remove(known, batch);
      this.#flushRemoved(batch);
      const next = parent.children[index];
      const tokens = tree.add(node, parent, next);
      if (tokens.length > 0) {
        record(kinds.insert, [parent.id, next?.id ?? -1, tokens]);
        tree.announce();
        index += 1;
      }
    }
  }
}
