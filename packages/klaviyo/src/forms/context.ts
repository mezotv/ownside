import type { Fields } from "@ownside/core/values";

import type { Block } from "./data.js";
import type { Field } from "./fields.js";
import type { Place } from "./places.js";
import type { Game } from "./stage.js";

/** What the blocks of a step can use of their form. */
export interface BlockContext {
  /** Runs the action of a button. */
  act: (block: Block, node: HTMLElement) => void;
  /** Whether the answers of the step can be sent. Shows what is wrong. */
  check: () => boolean;
  /** How often the form of a counter was submitted. */
  count: (blockId: string) => number;
  /** Fetches the coupon that belongs to this step. */
  coupon: () => Promise<string | undefined>;
  fields: Field[];
  games: Game[];
  known: Fields | null;
  /** Fills in what the text says about the visitor. */
  personalize: (html: string) => string;
  place: Place;
  /** Draws custom HTML, which can hold scripts. */
  renderHtml: ((node: HTMLElement, html: string) => void) | undefined;
  signal: AbortSignal;
  theme: Fields;
}
