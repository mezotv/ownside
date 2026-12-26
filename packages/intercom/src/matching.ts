import { quietly } from "@ownside/core/async";
import { every } from "@ownside/core/client";
import { fieldsOf, textOf } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import { idOf, rowsOf } from "./data.js";
import { findElement, isVisible } from "./page.js";
import type { Services } from "./services.js";
import { isMobile } from "./session.js";

type Check = () => boolean;

const compareText = (text: string, comparison: Value, wanted: string) => {
  switch (comparison) {
    case "eq": {
      return text === wanted;
    }
    case "ne": {
      return text !== wanted;
    }
    case "starts_with": {
      return text.startsWith(wanted);
    }
    case "ends_with": {
      return text.endsWith(wanted);
    }
    case "contains": {
      return text.includes(wanted);
    }
    case "not_contains": {
      return !text.includes(wanted);
    }
    case "known": {
      return text !== "";
    }
    case "regex": {
      try {
        // oxlint-disable-next-line require-unicode-regexp -- Accounts write patterns that only the older syntax allows.
        return new RegExp(wanted).test(text);
      } catch {
        return false;
      }
    }
    default: {
      return false;
    }
  }
};

const after = (delay: number): Check => {
  const started = performance.now();
  return () => performance.now() - started >= delay;
};
/** Time on the current address. It starts again when the address changes. */
const afterOnPage = (delay: number): Check => {
  let started = performance.now();
  let { href } = window.location;
  return () => {
    if (href !== window.location.href) {
      ({ href } = window.location);
      started = performance.now();
    }
    return performance.now() - started >= delay;
  };
};

const checkOf = (predicate: Fields): Check => {
  const checks = () => rowsOf(predicate.predicates).map(checkOf);
  const attribute = textOf(predicate.attribute) ?? "";
  const amount = Math.trunc(Number(idOf(predicate.value)));
  switch (predicate.type) {
    case "or": {
      const nested = checks();
      return () => nested.some((check) => check());
    }
    case "and": {
      const nested = checks();
      return () => nested.every((check) => check());
    }
    case "string": {
      const wanted = idOf(predicate.value).toLowerCase();
      return attribute === "client_attributes.last_visited_url"
        ? () =>
            compareText(
              window.location.href.toLowerCase(),
              predicate.comparison,
              wanted
            )
        : () => false;
    }
    case "duration_integer": {
      return attribute.includes("time_on_page")
        ? afterOnPage(amount * 1000)
        : after(amount * 1000);
    }
    case "duration_integer_ms": {
      return after(amount);
    }
    case "css_selector": {
      const selector = idOf(predicate.value);
      return () => isVisible(findElement(selector));
    }
    // The other types compare values that the service never gives to the page.
    default: {
      return () => false;
    }
  }
};

/** Build a check for a list of predicates that all have to hold. */
export const predicateCheck = (predicates: Value): Check =>
  checkOf({ predicates: predicates ?? [], type: "and" });

interface Candidate {
  active: boolean;
  check: Check;
  rule: Fields;
}
export interface MatchHandlers {
  matched: (rule: Fields, answer: Fields) => void;
  unmatched: (rule: Fields) => void;
  /** Called on every round while a rule with a page element is active. */
  refresh: (rule: Fields) => void;
}

const keyOf = (rule: Fields) =>
  [rule.ruleset_id, rule.ruleset_link_id, rule.ruleset_link_object_type]
    .map(idOf)
    .join(":");

/** Evaluate targeting rules in the page, and tell the service when one matches. */
export const createMatching = (
  { session, signal }: Services,
  handlers: MatchHandlers
) => {
  let known = new Map<string, Candidate>();
  let sequence = Promise.resolve();

  const request = async (rule: Fields) => {
    const optional = Object.fromEntries(
      ["checkpoint_id", "notification_record_id", "extra_context"].flatMap(
        (name) => (rule[name] ? [[name, rule[name]]] : [])
      )
    );
    const answer = await session.read(
      `/rulesets/${idOf(rule.ruleset_id)}/match`,
      // oxlint-disable-next-line sort-keys -- The service receives the fields in this order.
      {
        user_id: rule.user_id,
        company_id: rule.company_id,
        ruleset_link_id: rule.ruleset_link_id,
        predicates: JSON.stringify(rule.predicates ?? []),
        ...optional,
      }
    );
    if (answer && !signal.aborted) {
      handlers.matched(rule, answer);
    }
  };
  const match = (rule: Fields) => {
    if (!rule.contains_lca_predicate) {
      void quietly(request(rule));
      return;
    }
    const previous = sequence;
    const follow = async () => {
      await previous;
      await quietly(request(rule));
    };
    sequence = follow();
  };
  const evaluate = () => {
    for (const candidate of known.values()) {
      const { active, check, rule } = candidate;
      const type = rule.ruleset_link_object_type;
      const holds = !(type === "tour" && isMobile()) && check();
      if (holds && !active) {
        candidate.active = true;
        match(rule);
      } else if (holds) {
        handlers.refresh(rule);
      } else if (
        active &&
        (type === "banner" || rule.ruleset_match_behavior === "transient_match")
      ) {
        candidate.active = false;
        handlers.unmatched(rule);
      }
    }
  };
  let cancel: (() => void) | undefined;
  return {
    /** Replace the rules. A rule that stays keeps its timers and its state. */
    set(rules: Value) {
      const previous = known;
      known = new Map(
        rowsOf(rules).map((rule) => {
          const key = keyOf(rule);
          return [
            key,
            previous.get(key) ?? {
              active: false,
              check: predicateCheck(fieldsOf(rule).predicates),
              rule,
            },
          ];
        })
      );
      for (const [key, { active, rule }] of previous) {
        if (active && !known.has(key)) {
          handlers.unmatched(rule);
        }
      }
      cancel ??= every(signal, 500, evaluate);
      evaluate();
    },
  };
};
