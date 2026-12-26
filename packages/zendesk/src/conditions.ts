import { fieldsOf, isText, listOf, textOf } from "@ownside/core/values";
import type { Value } from "@ownside/core/values";

/** What campaign conditions can ask about the visit. */
export interface VisitFacts {
  repeat: boolean;
  scrollDepth: number | null;
  sinceCart: number | null;
  sinceEmptySearch: number | null;
  dwelledProducts: number;
}
type Fact = string | number | null | undefined;

const regionOf = (language: string) => {
  const name = language.toLowerCase();
  if (["zh-cn", "zh-sg"].includes(name)) {
    return "zh-cn";
  }
  return ["zh-hk", "zh-mo", "zh-tw"].includes(name)
    ? "zh-tw"
    : (name.split("-")[0] ?? name);
};
const factOf = (target: string, facts: VisitFacts): Fact => {
  switch (target) {
    case "/visitor/path": {
      return location.href;
    }
    case "/visitor/page_title": {
      return document.title;
    }
    case "/visitor/type": {
      return facts.repeat ? "Repeat" : "New";
    }
    case "/device/language": {
      return regionOf(navigator.language);
    }
    case "/commerce/max_scroll_depth": {
      return facts.scrollDepth;
    }
    case "/commerce/time_since_add_to_cart_ms": {
      return facts.sinceCart;
    }
    case "/commerce/time_since_zero_search_results_ms": {
      return facts.sinceEmptySearch;
    }
    case "/commerce/dwelled_product_page_count": {
      return facts.dwelledProducts;
    }
    default: {
      return undefined;
    }
  }
};

const compare = (name: string, fact: string | number, args: Value[]) => {
  const text = String(fact).toLowerCase();
  const words = args.map((value) => String(value).toLowerCase());
  const [first = ""] = words;
  const amount = Number(fact);
  const limit = Number(first);
  switch (name) {
    case "containsAnyString": {
      return words.some((word) => text.includes(word));
    }
    case "containsNoneString": {
      return !words.some((word) => text.includes(word));
    }
    case "equals": {
      return text === first;
    }
    case "notequals": {
      return text !== first;
    }
    case "greater": {
      return amount > limit;
    }
    case "greaterequals": {
      return amount >= limit;
    }
    case "less": {
      return amount < limit;
    }
    case "lessequals": {
      return amount <= limit;
    }
    default: {
      return false;
    }
  }
};

/** Return the IDs of the paths of which every condition holds. */
export const matchingPaths = (paths: Value, facts: VisitFacts) =>
  listOf(paths)
    .map(fieldsOf)
    .filter(({ condition }) =>
      listOf(fieldsOf(condition).args)
        .filter((entry) => entry !== true && entry !== false)
        .map(fieldsOf)
        .every((entry) => {
          const fact = factOf(textOf(entry.target) ?? "", facts);
          return (
            fact !== undefined &&
            fact !== null &&
            compare(textOf(entry.function) ?? "", fact, listOf(entry.args))
          );
        })
    )
    .map(({ path_id: id }) => id)
    .filter((id) => isText(id) || Number.isFinite(id));
