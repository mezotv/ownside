import type { Fields } from "@ownside/core/values";

import type { Tracker } from "../tracker.js";
import type { Block, Form, View } from "./data.js";
import type { Place } from "./places.js";
import type { FormEvent, Report } from "./reporter.js";
import type { MessageIds } from "./service.js";
import type { ShopSync } from "./shop-sync.js";

/** A subscription whose phone number still needs a code. */
export interface PendingCode {
  body: Fields;
  phone: string;
}

/** What the forms of a page share. */
export interface Shared {
  /** Coupon codes that came with the result of a game, by step. */
  codes: Map<string, string>;
  /** Which step a game chose, by the step that it replaces. */
  outcomes: Map<string, string>;
  /** Steps whose game already ran. */
  played: Set<string>;
  shopSync: ShopSync;
  /** The last subscription that Klaviyo got from any form. */
  subscription: Fields | undefined;
}
export const createShared = (shopSync: ShopSync): Shared => ({
  codes: new Map(),
  outcomes: new Map(),
  played: new Set(),
  shopSync,
  subscription: undefined,
});

/** What an open form remembers of the steps before. */
export interface Memory {
  /** Every answer so far, for a form about a sold-out product. */
  answers: Fields;
  /** The most that the visitor gave: 0 for a contact, 1 for other answers, 2 for nothing. */
  rank: number;
  /** The contact that earlier steps sent. */
  sent: Fields;
}

/** A game of chance that shows the chosen step. */
export interface Game {
  blockId: string;
  finish: (viewId?: string) => void;
}

/** What the action of a button can do with its open form. */
export interface Stage {
  /** Tell screen readers which button worked. */
  announce: (block: Block) => void;
  /** The answers of this step, with the hidden values of the step and the button. */
  answers: (block: Block) => Fields;
  /** Validate the inputs, or only those of one type. */
  check: (type?: string) => boolean;
  close: (options: { isMeasured: boolean; isSubmit: boolean }) => void;
  /** Show an error in place of the steps. */
  fail: (message?: string) => void;
  /** Mark the code input, because Klaviyo refused the code. */
  failCode: () => void;
  readonly form: Form;
  readonly games: readonly Game[];
  go: (viewId: string) => void;
  /** Whether a "submit" metric was sent for this form. */
  readonly isSubmitted: boolean;
  readonly memory: Memory;
  messageIds: MessageIds;
  readonly openAppLink: ((address: string) => void) | undefined;
  /** Returns false when the account has no such form. */
  openForm: (formId: string) => boolean;
  pendingCode: PendingCode | undefined;
  readonly place: Place;
  /** Forget the last visitor when a form on a shared device starts again. */
  renew: () => void;
  report: (event: FormEvent, options?: Report) => Promise<void>;
  /** Ask once for a message about the product, with the answers so far. */
  requestStock: () => void;
  readonly senders: Fields;
  readonly shared: Shared;
  readonly signal: AbortSignal;
  readonly step: number;
  readonly tracker: Tracker;
  /** What the visitor allows to measure in emails, when this step asks. */
  readonly tracking: Fields | undefined;
  readonly view: View;
}

export const blocksOf = ({ columns }: View) =>
  columns.flatMap(({ rows }) => rows.flat());
