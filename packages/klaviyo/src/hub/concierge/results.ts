import type { Fields, Value } from "@ownside/core/values";
import {
  fieldsOf,
  isPresent,
  listOf,
  numberOf,
  textOf,
} from "@ownside/core/values";

import { readProduct } from "../../recommendations/products.js";
import type { Product } from "../../recommendations/products.js";
import type { Guide, Search } from "./guide.js";
import type { StreamEvent } from "./stream.js";

export interface Offer {
  product: Product;
  reason: string;
}
export interface Group {
  name: string;
  /** Nothing while the service still looks for products. */
  offers: Offer[] | undefined;
  position: number;
}

const readOffer = (value: Value): Offer | undefined => {
  const { reason, versions } = fieldsOf(value);
  const { product } = fieldsOf(listOf(versions)[0]);
  return product
    ? { product: readProduct(product), reason: textOf(reason) ?? "" }
    : undefined;
};

/** What the service found so far. */
export class Results {
  examples: string[] = [];
  readonly groups = new Map<number, Group>();
  /** Whether the service told what it understood. */
  isUnderstood = false;
  /** What the service needs to know to narrow these results. */
  refineWith: Fields | undefined;
  state: "done" | "error" | "loading" = "loading";
  subtitle = "";
  title = "";

  /** Ask for the results, and tell the listener about every step. */
  async follow(
    guide: Guide,
    search: Search,
    signal: AbortSignal,
    onChange: () => void
  ) {
    try {
      for await (const event of guide.answer(search, signal)) {
        if (signal.aborted) {
          return;
        }
        this.read(event);
        onChange();
        if (this.state !== "loading") {
          return;
        }
      }
    } catch {
      // An answer that stops before its end is as good as none.
    }
    if (!signal.aborted) {
      this.state = "error";
      onChange();
    }
  }

  get inOrder() {
    return [...this.groups.values()].toSorted(
      (first, second) => first.position - second.position
    );
  }

  private read({ data, name }: StreamEvent) {
    const position = numberOf(data.position) ?? 0;
    switch (name) {
      case "understanding": {
        this.isUnderstood = true;
        this.title = textOf(data.title) ?? "";
        this.subtitle = textOf(data.subtitle) ?? "";
        this.examples = listOf(data.refineExamples)
          .map((example) => textOf(example))
          .filter(isPresent);
        break;
      }
      case "group_planned": {
        this.groups.set(position, {
          name: textOf(data.name) ?? "",
          offers: undefined,
          position,
        });
        break;
      }
      case "group_ready": {
        this.groups.set(position, {
          name: textOf(data.name) ?? "",
          offers: listOf(data.products).map(readOffer).filter(isPresent),
          position,
        });
        break;
      }
      case "group_empty": {
        this.groups.delete(position);
        break;
      }
      case "done": {
        this.state = "done";
        this.refineWith = data.refineWith
          ? fieldsOf(data.refineWith)
          : undefined;
        break;
      }
      case "error": {
        this.state = "error";
        break;
      }
      default:
    }
  }
}
