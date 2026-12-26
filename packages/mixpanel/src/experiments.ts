import { later } from "@ownside/core/client";
import { observeRoutes } from "@ownside/core/page";
import { fieldsOf, isFields, isText, listOf } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import { currentUrl } from "./environment.js";
import type { Variant } from "./flag-store.js";
import type { FlagObserver } from "./flags.js";
import type { Logger } from "./logger.js";
import { isOnPage, pageKey } from "./url-target.js";
import { createVisualChanges } from "./visual-changes.js";

export interface ExperimentHost {
  readonly config: {
    visual_experiments: boolean;
    visual_experiments_hide_timeout_ms: number;
  };
  readonly logger: Logger;
  readonly signal: AbortSignal;
  flags: () => Map<string, Variant>;
  report: (name: string, variant: Variant) => void;
}
const largest = 32_768;
const isTooLarge = (value: Value) => JSON.stringify(value).length > largest;
const coverClass = "mp-antiflicker-hide";
const coverId = "mp-antiflicker-style";
let covers = 0;

/** Hide the page until the first variants are in place, or until the time limit. */
const coverPage = (signal: AbortSignal, limit: number) => {
  let covered = true;
  const reveal = () => {
    if (!covered) {
      return;
    }
    covered = false;
    covers -= 1;
    if (covers === 0) {
      document.documentElement.classList.remove(coverClass);
      document.querySelector(`#${coverId}`)?.remove();
    }
  };
  if (covers === 0) {
    const style = document.createElement("style");
    style.id = coverId;
    style.textContent = `html.${coverClass}{opacity:0 !important}`;
    (document.head ?? document.documentElement).append(style);
    document.documentElement.classList.add(coverClass);
  }
  covers += 1;
  later(signal, limit > 0 ? limit : 2000, reveal);
  signal.addEventListener("abort", reveal, { once: true });
  return reveal;
};

const anyPresent = (selectors: string[], logger: Logger) =>
  selectors.some((selector) => {
    try {
      return document.querySelector(selector) !== null;
    } catch {
      logger.error(`Invalid exposure selector: ${selector}`);
      return false;
    }
  });

interface Match {
  changes: Fields[];
  name: string;
  selectors: string[];
  variant: Variant;
}
interface Preview {
  changes: Fields[];
  page: string;
}

/** Visual experiments: apply the changes of the visitor's variants on matching pages. */
export class VisualExperiments implements FlagObserver {
  readonly #host: ExperimentHost;
  readonly #visual: ReturnType<typeof createVisualChanges>;
  #applied = false;
  #editor: { id: string; page: string } | undefined;
  #hidden = new Set<string>();
  #key: string | undefined;
  #preview: Preview | undefined;
  #reveal: (() => void) | undefined;
  #round = 0;
  #started = false;
  #watcher: MutationObserver | undefined;

  constructor(host: ExperimentHost) {
    this.#host = host;
    this.#visual = createVisualChanges(host.logger);
  }

  /** The bridge for Mixpanel's visual editor, or undefined when the option is off. */
  start() {
    const { config, signal } = this.#host;
    if (!config.visual_experiments || this.#started) {
      return;
    }
    this.#started = true;
    this.#reveal = coverPage(signal, config.visual_experiments_hide_timeout_ms);
    observeRoutes(signal, ["push", "replace", "pop", "hash"], () => {
      if (this.#matches(this.#host.flags()).key !== this.#key) {
        this.#refresh();
      }
    });
    signal.addEventListener("abort", () => {
      this.#watcher?.disconnect();
      this.#visual.revert();
    });
    return {
      applyVisualChanges: (changes: Fields[]) => {
        this.#preview = {
          changes: [...changes],
          page: this.#editor?.page ?? pageKey(),
        };
        this.#refresh();
      },
      endEditorSession: (id: string) => {
        if (this.#editor?.id === id) {
          this.#editor = undefined;
          this.#preview = undefined;
          this.#hidden.delete(id);
          this.#refresh();
        }
      },
      revertVisualChanges: () => {
        this.#preview = undefined;
        this.#refresh();
      },
      startEditorSession: (id: string) => this.#edit(id),
    };
  }
  #edit(id: string) {
    const page = pageKey();
    const current = this.#editor;
    if (
      !id ||
      (current?.id === id &&
        (current.page === page || this.#isPreviewed(this.#host.flags())))
    ) {
      return;
    }
    if (current) {
      this.#hidden.delete(current.id);
    }
    this.#editor = { id, page };
    this.#preview = undefined;
    if (!this.#hidden.has(id)) {
      this.#hidden.add(id);
      this.#refresh();
    }
  }

  changed(flags: Map<string, Variant>) {
    this.#apply(flags);
  }
  ready() {
    this.#reveal?.();
  }
  reset() {
    this.#refresh();
  }
  #refresh() {
    this.#apply(this.#host.flags());
  }

  #isPreviewed(flags: Map<string, Variant>) {
    if (!this.#preview) {
      return false;
    }
    return (
      this.#preview.page === pageKey() ||
      [...flags.values()].some((variant) => {
        const change = fieldsOf(variant.value).$mp;
        return (
          variant.experiment_id === this.#editor?.id &&
          isFields(change) &&
          isOnPage(change)
        );
      })
    );
  }
  #matches(flags: Map<string, Variant>) {
    const matches: Match[] = [];
    for (const [name, variant] of flags) {
      const change = fieldsOf(variant.value).$mp;
      if (
        isFields(change) &&
        !this.#hidden.has(String(variant.experiment_id)) &&
        isOnPage(change)
      ) {
        matches.push({
          changes: listOf(change.visualChanges).map(fieldsOf),
          name,
          selectors: listOf(change.exposureSelectors).filter(isText),
          variant,
        });
      }
    }
    const isPreviewed = this.#isPreviewed(flags);
    const names = matches.map(({ name, variant }) =>
      JSON.stringify([name, variant.key])
    );
    return {
      isPreviewed,
      key: `${isPreviewed ? "preview;" : ""}${names.toSorted().join(",")}`,
      matches,
    };
  }

  #apply(flags: Map<string, Variant>) {
    this.#round += 1;
    const round = this.#round;
    const { logger } = this.#host;
    const { isPreviewed, key, matches } = this.#matches(flags);
    this.#key = key;
    const valid = matches.filter(({ changes, name }) => {
      const tooLarge = isTooLarge(changes);
      if (tooLarge) {
        logger.error(`Ignoring visual changes for ${name}: too large`);
      }
      return !tooLarge;
    });
    const exposed = this.#host.config.visual_experiments ? valid : [];
    this.#watcher?.disconnect();
    // Look for exposure elements on the original page, not on the changed one.
    if (this.#applied && exposed.some(({ selectors }) => selectors.length)) {
      this.#visual.revert();
      this.#applied = false;
    }
    const isVisible = ({ selectors }: Match) =>
      selectors.length === 0 || anyPresent(selectors, logger);
    const visible = exposed.filter(isVisible);
    const waiting = exposed.filter((match) => !visible.includes(match));
    const changes = valid.flatMap((match) => match.changes);
    if (isPreviewed && this.#preview) {
      if (isTooLarge(this.#preview.changes)) {
        logger.error("Ignoring the editor preview: too large");
      } else {
        changes.push(...this.#preview.changes);
      }
    }
    if (this.#started && changes.length > 0) {
      this.#visual.apply(changes);
      this.#applied = true;
    } else if (this.#applied) {
      this.#visual.revert();
      this.#applied = false;
    }
    this.#waitFor(waiting);
    for (const match of visible) {
      if (round === this.#round) {
        this.#report(match);
      }
    }
    if (round === this.#round) {
      this.ready();
    }
  }
  #report({ name, variant }: Match) {
    this.#host.report(name, { ...variant, matched_url: currentUrl() });
  }
  #waitFor(matches: Match[]) {
    let waiting = matches;
    if (waiting.length === 0) {
      return;
    }
    const watcher = new MutationObserver(() => {
      const found = waiting.filter(({ selectors }) =>
        anyPresent(selectors, this.#host.logger)
      );
      waiting = waiting.filter((match) => !found.includes(match));
      if (waiting.length === 0) {
        watcher.disconnect();
      }
      for (const match of found) {
        this.#report(match);
      }
    });
    watcher.observe(document.documentElement, {
      attributes: true,
      childList: true,
      subtree: true,
    });
    this.#watcher = watcher;
  }
}
