import { listen as addListeners } from "@ownside/replay/observer";

import {
  createBlocks,
  isMaskedAround,
  isReadable,
  privateFields,
} from "./blocks.js";
import type { RecordedEvent } from "./events.js";
import { afterCall } from "./hooks.js";
import { Mutations } from "./mutations.js";
import { isExcluded, Tree } from "./nodes.js";
import type { NodeRecord } from "./nodes.js";
import type { EventQueue, FramePlace } from "./queue.js";
import type { PageContext, Scope, Watcher } from "./scope.js";
import { createScrubber } from "./scrub.js";
import { Sizes } from "./sizes.js";
import { UrlIds } from "./url-ids.js";
import type { View } from "./view.js";
import { topWatchers, watchers } from "./watchers/index.js";
import { watchViewport } from "./watchers/viewport.js";
import type { Viewport } from "./watchers/viewport.js";

export interface RecorderOptions {
  intercept: (listener: (event: RecordedEvent) => void) => void;
  page: PageContext;
  place?: Required<FramePlace> | undefined;
  queue: EventQueue;
  view: View;
}

const guard = (task: () => void) => {
  try {
    task();
  } catch {
    // A page must not notice a failure of its recorder.
  }
};

/** Record one window, which is the page or a frame in it. */
export class Recorder {
  readonly scope: Scope;
  readonly #controller = new AbortController();
  readonly #listeners: (() => void)[] = [];
  readonly #restores: (() => void)[] = [];
  readonly #collectors: (() => void)[] = [];
  readonly #viewport: Viewport;
  readonly #watchers: Watcher[] = [];
  #loaded = false;

  constructor({ intercept, page, place, queue, view }: RecorderOptions) {
    const { signal } = this.#controller;
    const hidden = privateFields(
      page.environment.recordInputs ?? false,
      (selector) => isReadable(view, selector)
    );
    const scrub = createScrubber(page.settings, view, hidden);
    const record: Scope["record"] = (kind, args, resolve) =>
      queue.record(kind, args, place, resolve);
    const findBlock = createBlocks(page.settings, view, hidden);
    const tree = new Tree(scrub, findBlock, () => page.consent, {
      isMasked: () =>
        place !== undefined && isMaskedAround(view, findBlock, page.consent),
      onAdd: this.#onAdd,
      onRemove: this.#onRemove,
    });
    const base = {
      cleanup: (restore: () => void) => {
        this.#restores.push(restore);
      },
      collect: (collector: () => void) => {
        this.#collectors.push(collector);
      },
      guard,
      intercept,
      isTop: place === undefined,
      listen: (
        target: EventTarget,
        types: readonly string[],
        handler: (event: Event) => void
      ) => {
        const run = (event: Event) => guard(() => handler(event));
        const add = () => addListeners(target, types, run);
        this.#restores.push(add());
        this.#listeners.push(add);
      },
      page,
      place,
      record,
      scrub,
      signal,
      tree,
      view,
    };
    const urlIds = new UrlIds(base);
    // SAFETY: The three parts that are still missing are added in the next lines, before anything
    // uses the scope.
    this.scope = Object.assign(base, { urlIds }) as Scope;
    this.scope.sizes = new Sizes(this.scope);
    this.scope.mutations = new Mutations(this.scope);
    const all = this.scope.isTop ? [...watchers, ...topWatchers] : watchers;
    for (const create of all) {
      guard(() => {
        const watcher = create(this.scope);
        if (watcher) {
          this.#watchers.push(watcher);
        }
      });
    }
    this.#viewport = watchViewport(this.scope);
    this.#watchers.push(this.#viewport);
    this.scope.mutations.onAttributes((changed) => {
      for (const watcher of this.#watchers) {
        watcher.onAttributes?.(changed);
      }
    });
    // Writing a new document removes the listeners of the old one.
    afterCall(this.scope, view.Document.prototype, "close", (written) => {
      if (written === view.document) {
        for (const add of this.#listeners) {
          add();
        }
      }
    });
    this.#restores.push(queue.collect(this.collect));
  }

  /** Look again at the size and the position of the page. */
  checkSoon() {
    this.#viewport.checkSoon();
  }

  /** The browser completes its timing only after the event. */
  load() {
    this.#loaded = true;
    this.#finishLoad();
  }

  /** Describe everything again, because other rules apply now. */
  refresh() {
    this.scope.mutations.refreshAll();
  }

  finish() {
    if (!this.#loaded) {
      this.#finishLoad();
    }
  }

  stop() {
    for (const { finish } of this.#watchers) {
      if (finish) {
        guard(finish);
      }
    }
    this.scope.urlIds.flush();
    this.#controller.abort();
    for (const restore of this.#restores.toReversed()) {
      guard(restore);
    }
  }

  #finishLoad() {
    for (const { onLoad } of this.#watchers) {
      if (onLoad) {
        guard(onLoad);
      }
    }
  }

  /** Write the changes since the last batch. */
  readonly collect = () => {
    guard(this.scope.mutations.collect);
    for (const collector of this.#collectors) {
      guard(collector);
    }
  };

  readonly #onAdd = (record: NodeRecord) => {
    const { mutations, sizes } = this.scope;
    if (record.waits) {
      mutations.wait(record);
    }
    if (record.shadow === undefined && record.node.nodeType === 11) {
      mutations.observe(record.node);
    }
    guard(() => sizes.onAdd(record));
    if (isExcluded(record)) {
      return;
    }
    for (const { onAdd } of this.#watchers) {
      if (onAdd) {
        guard(() => onAdd(record));
      }
    }
  };

  readonly #onRemove = (record: NodeRecord) => {
    this.scope.sizes.remove(record);
    for (const { onRemove } of this.#watchers) {
      if (onRemove) {
        guard(() => onRemove(record));
      }
    }
  };
}
