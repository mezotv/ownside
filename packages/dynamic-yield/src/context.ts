import { every, later } from "@ownside/core/client";
import { observeHistory } from "@ownside/core/navigation";
import { fieldsOf, isFields, isText, listOf } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import { checkCondition } from "./conditions.js";
import type { Runtime } from "./runtime.js";
import type { PageContext } from "./site.js";
import { withoutHash, withoutProtocol, withoutQuery } from "./urls.js";

type Listener = (context: PageContext | undefined) => void;

const readContext = (value: Value): PageContext | undefined => {
  if (!(isFields(value) && isText(value.type))) {
    return;
  }
  const context: PageContext = { ...value, type: value.type };
  if (Array.isArray(value.data)) {
    context.data = value.data.map(String);
  }
  return context;
};
const isSame = (left?: PageContext, right?: PageContext) =>
  JSON.stringify(left) === JSON.stringify(right);

/** The parts of the address that a rule's pattern captures. */
const readAddress = (condition: Fields): Value[] => {
  const text = withoutProtocol(location.href.toLowerCase());
  const flags = isText(condition.selectParameter2)
    ? condition.selectParameter2
    : "";
  try {
    const pattern = new RegExp(
      String(condition.selectParameter),
      `${flags.replace("g", "")}g`
    );
    const found = [...text.matchAll(pattern)].map((match) => match[1]);
    return flags ? found : found.slice(0, 1);
  } catch {
    return [];
  }
};

/** Find out what kind of page this is, and follow it on single-page sites. */
export const createContext = (runtime: Runtime) => {
  const { data, enabled, hooks, signal, state } = runtime;
  const usesRules = enabled("CONTEXT_RULES");
  const rules = usesRules
    ? listOf(data.sectionConfig?.context_rules).map((rule) => fieldsOf(rule))
    : [];
  const other = rules.find(({ context }) => context === "other");
  const followsAddress = enabled("SPA_FLOW") && !enabled("MANUAL_SPA_TRIGGER");
  const listeners = new Set<Listener>();
  /** `DY.recommendationContext` */
  let given = state.recommendationContext;
  let current: PageContext | undefined;
  /** What rules, the address or the page said last. */
  let detected: PageContext | undefined;
  let isCommand = false;
  let takesPageContext = true;
  /** The rule whose data is followed now. */
  let following = new AbortController();
  /** The search for a page that no rule describes. */
  let search = new AbortController();
  let answer: ((context: PageContext) => void) | undefined;
  const stopSearch = () => {
    search.abort();
    answer = undefined;
  };

  const announce = (value: PageContext | undefined, force = false) => {
    if (signal.aborted) {
      return;
    }
    const next = value ?? readContext(given);
    if (!force && isSame(next, current)) {
      given = next && { ...next };
      return;
    }
    state.recommendationContext = next && { ...next };
    current = next;
    for (const listener of listeners) {
      listener(next);
    }
  };
  const report = (next?: PageContext) => {
    detected = next;
    if (!isCommand) {
      announce(next);
    }
  };
  const reportChange = (next: PageContext | undefined) => {
    if (!isSame(detected, next)) {
      report(next);
    }
  };
  /** The page's own context counts once, or always on sites with `SPA_FLOW`. */
  const takePageContext = () => {
    const next = readContext(given);
    takesPageContext = followsAddress;
    if (next) {
      stopSearch();
    }
    reportChange(next);
  };
  /** Take over a value of `DY.recommendationContext`. */
  const accept = (value: Value) => {
    const previous = readContext(given);
    given = value;
    const next = readContext(given);
    if (isSame(previous, next)) {
      return;
    }
    if (takesPageContext) {
      takePageContext();
    }
    if (next) {
      answer?.(next);
    }
  };
  const isRuleFor = (rule: Fields) => {
    const groups = listOf(
      fieldsOf(rule.pageTypeConditions).disjunctiveConditions
    ).map((group) => fieldsOf(group));
    return (
      groups.length > 0 &&
      groups.every(({ conds, condType }) =>
        listOf(conds).some((condition) =>
          checkCondition(String(condType), fieldsOf(condition), runtime)
        )
      )
    );
  };
  /** Collect the page's data as a rule describes it, and keep following it. */
  const follow = (rule: Fields, delay: number) => {
    following.abort();
    following = new AbortController();
    const end = AbortSignal.any([signal, following.signal]);
    const parts = new Map<Fields, Value[]>();
    let collected: string | undefined;
    let cancel: (() => void) | undefined;
    const collect = () => {
      const values = [...parts.values()];
      const text = JSON.stringify(values);
      if (text !== collected) {
        collected = text;
        reportChange({
          data: values
            .flat()
            .filter((item) => item !== undefined)
            .map(String),
          type: String(rule.context).toUpperCase(),
        });
      }
    };
    const update = (condition: Fields, value: Value[]) => {
      parts.set(condition, value);
      cancel?.();
      cancel = later(end, delay, collect);
    };
    const groups = listOf(
      fieldsOf(rule.dataConditions).disjunctiveConditions
    ).map((group) => fieldsOf(group));
    if (!groups.length) {
      collect();
    }
    for (const { conds, condType } of groups) {
      for (const condition of listOf(conds).map((item) => fieldsOf(item))) {
        if (condType === "_ExtractCurrentPage") {
          update(condition, readAddress(condition));
        } else {
          let last = "";
          let busy = false;
          const read = async () => {
            if (busy) {
              return;
            }
            busy = true;
            const value = await hooks.evaluate?.({
              code: String(condition.selectParameter),
            });
            busy = false;
            const text = JSON.stringify(value);
            if (value !== undefined && text !== last) {
              last = text;
              update(condition, Array.isArray(value) ? value : [value]);
            }
          };
          if (hooks.evaluate) {
            every(end, 10, () => {
              void read();
            });
          }
        }
      }
    }
  };
  /** No rule describes the page. Give it time to say what it is. */
  const searchContext = () => {
    search = new AbortController();
    const end = AbortSignal.any([signal, search.signal]);
    queueMicrotask(() => {
      if (end.aborted) {
        return;
      }
      if (data.sectionConfig?.context_fallback !== "false") {
        given = undefined;
        later(end, enabled("EXTENDED_OTHER_CONTEXT") ? 500 : 100, () => {
          stopSearch();
          if (other) {
            follow(other, 0);
          } else {
            report({ data: [], type: "OTHER" });
          }
        });
      }
      answer = (next) => {
        stopSearch();
        report(next);
      };
      const known = readContext(given);
      if (known) {
        answer(known);
      }
    });
  };
  const detect = () => {
    stopSearch();
    const rule = rules.find((item) => isRuleFor(item));
    if (rule) {
      follow(rule, 100);
    } else {
      following.abort();
      searchContext();
    }
  };
  const readPage = () => {
    const address = withoutQuery(location.href);
    return enabled("CONTEXT_DETECTION_URL_IGNORE_HASH")
      ? withoutHash(address)
      : address;
  };
  const followAddress = () => {
    let last = readPage();
    const check = () => {
      const next = readPage();
      if (next !== last) {
        last = next;
        report();
        detect();
      }
    };
    const stop = observeHistory(history, (_args, method) => {
      if (method === "pushState") {
        check();
      }
    });
    signal.addEventListener("abort", stop);
    window.addEventListener("popstate", check, { signal });
    window.addEventListener("hashchange", check, { signal });
  };
  const followTitle = () => {
    const usesTitle = rules.some((rule) =>
      listOf(fieldsOf(rule.pageTypeConditions).disjunctiveConditions).some(
        (group) => fieldsOf(group).condType === "_PageTitle"
      )
    );
    const title = usesTitle && document.querySelector("head > title");
    if (title) {
      const observer = new MutationObserver(detect);
      observer.observe(title, { childList: true });
      signal.addEventListener("abort", () => observer.disconnect());
    }
  };
  /** Set the context through `DY.API("context")` or `DY.API("spa")`. */
  const set = (value: Value) => {
    isCommand = true;
    announce(readContext(value), true);
    isCommand = false;
  };

  return {
    /** Take over a context without starting a new page. */
    assign: (value: Value) => announce(readContext(value)),
    current: () => readContext(given),
    onChange: (listener: Listener) => {
      listeners.add(listener);
    },
    set,
    start() {
      const descriptor = Object.getOwnPropertyDescriptor(
        state,
        "recommendationContext"
      );
      Object.defineProperty(state, "recommendationContext", {
        configurable: true,
        enumerable: true,
        get: () => given,
        set: accept,
      });
      signal.addEventListener("abort", () => {
        Reflect.deleteProperty(state, "recommendationContext");
        if (descriptor || given !== undefined) {
          state.recommendationContext = given;
        }
      });
      if (usesRules) {
        detect();
      }
      if (followsAddress) {
        followAddress();
      }
      followTitle();
      if (readContext(given)) {
        takePageContext();
      }
    },
  };
};
export type ContextStore = ReturnType<typeof createContext>;
