import { textOf } from "@ownside/core/values";
import type { Value } from "@ownside/core/values";

import { kinds } from "../kinds.js";
import { resourceTypes } from "../resources.js";
import type { Scope } from "../scope.js";
import { entryFormats, scriptFormat } from "./performance-fields.js";
import type { EntryFormat } from "./performance-fields.js";

/** Requests that a script makes keep their address. Those of elements get a number instead. */
const scriptInitiators = new Set([
  "",
  "xmlhttprequest",
  "fetch",
  "script",
  "beacon",
]);

export type Source = Record<string, Value>;

/** Write performance entries in the short form of the recording. */
export class EntryWriter {
  readonly #scope: Scope;
  #marks = 0;

  constructor(scope: Scope) {
    this.#scope = scope;
  }

  write({ fields, type }: EntryFormat, source: Source, replaced: Source = {}) {
    const { record, tree } = this.#scope;
    const values = fields.map((name): Value => {
      if (name === "target" || name === "element") {
        // SAFETY: Entries refer to elements only with these two names.
        return tree.id(source[name] as Node | null | undefined);
      }
      return replaced[name] ?? source[name] ?? -1;
    });
    record(kinds.performance, [type, ...values]);
  }

  readonly writeEntry = (entry: PerformanceEntry) => {
    const { page, scrub } = this.#scope;
    const known = entryFormats.get(entry.entryType);
    if (!known) {
      return;
    }
    // SAFETY: The formats name the fields that these entries have, and a missing one gives -1.
    const source = entry as PerformanceEntry & Source;
    switch (entry.entryType) {
      case "mark":
      case "measure": {
        const { maximumPerformanceEntries } = page.settings.organization;
        if (this.#marks < maximumPerformanceEntries) {
          this.#marks += 1;
          this.write(known, source);
        }
        break;
      }
      case "navigation": {
        this.write(known, source, { name: scrub.strictUrl(entry.name) });
        break;
      }
      case "resource": {
        this.#writeResource(known, source);
        break;
      }
      case "long-animation-frame": {
        const { scripts } = source;
        for (const script of Array.isArray(scripts) ? scripts : []) {
          // SAFETY: The browser describes each script with an object.
          this.#writeScript(script as Source);
        }
        this.write(known, source);
        break;
      }
      default: {
        this.write(known, source);
      }
    }
  };

  #writeResource(known: EntryFormat, source: Source) {
    const { page, scrub } = this.#scope;
    const { recordImageTiming, recordResourceTiming } =
      page.settings.organization;
    const initiator = textOf(source.initiatorType) ?? "";
    const isImage = initiator === "img" || initiator === "image";
    if (!recordResourceTiming || (isImage && !recordImageTiming)) {
      return;
    }
    const address = textOf(source.name) ?? "";
    const isFrame = initiator === "frame" || initiator === "iframe";
    const url = isFrame ? scrub.strictUrl(address) : scrub.url(address);
    if (initiator === "css" && url === address) {
      void page.resources.add(url, resourceTypes.inCss);
    }
    this.write(known, source, { name: this.#hide(initiator, url) });
  }

  #hide(initiator: string, url: string) {
    const { urlIds } = this.#scope;
    if (scriptInitiators.has(initiator)) {
      return url;
    }
    return initiator === "css" ? urlIds.hashed(url) : urlIds.numbered(url);
  }

  #writeScript(script: Source) {
    const { scrub } = this.#scope;
    const invoker = this.#hideInvoker(script);
    this.write(scriptFormat, script, {
      sourceURL: scrub.url(textOf(script.sourceURL) ?? ""),
      ...(invoker !== undefined && { invoker }),
    });
  }

  /** Some kinds of script name an address as what started them. */
  #hideInvoker({ invoker: original, invokerType }: Source) {
    const { scrub } = this.#scope;
    const invoker = textOf(original) ?? "";
    if (invokerType === "event-listener") {
      return invoker.replaceAll(
        /\[src=(?<url>.*)\]/giu,
        (_match, url: string) => `[src=${scrub.strictUrl(url)}]`
      );
    }
    return invokerType === "classic-script" || invokerType === "module-script"
      ? scrub.url(invoker)
      : undefined;
  }
}
