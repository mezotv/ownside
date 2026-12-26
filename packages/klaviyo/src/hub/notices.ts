import { later } from "@ownside/core/client";
import type { Fields } from "@ownside/core/values";

import { nestedController } from "../forms/scope.js";
import type { Product } from "../recommendations/products.js";
import { Topic } from "./chat/topic.js";

export type Notice =
  | { id: number; kind: "chat"; sender: string | undefined; text: string }
  | { kind: "cart" }
  | { kind: "favorites"; product: Product }
  | { kind: "product"; product: Fields };

const leavingTime = 700;
const pause = 100;
const bubbleTime = 5000;
const times = new Map<Notice["kind"], number>([
  ["chat", 5000],
  ["favorites", 4000],
]);

/** The news that the button of the hub grows for, one after the other. */
export class Notices {
  readonly changes = new Topic();
  current: Notice | undefined;
  isLeaving = false;
  private canOffer = false;
  private isBusy = false;
  private isDismissed = false;
  private offer: Notice | undefined;
  private readonly signal: AbortSignal;
  private timer: AbortController | undefined;
  private waiting: Notice[] = [];

  constructor(signal: AbortSignal) {
    this.signal = signal;
  }

  /** What waits while the visitor sees the offer of a product. */
  get next() {
    return this.current?.kind === "product" ? this.waiting[0] : undefined;
  }

  /** Whether the visitor may see offers of products. */
  allowOffers(canOffer: boolean) {
    this.canOffer = canOffer;
    this.move();
  }

  add(notice: Notice) {
    const { current, isLeaving } = this;
    if (
      notice.kind === "favorites" &&
      current?.kind === "favorites" &&
      !isLeaving
    ) {
      this.show(notice);
      return;
    }
    this.waiting = [
      ...this.waiting.filter(({ kind }) => kind !== notice.kind),
      notice,
    ];
    if (current?.kind === "product") {
      this.passWaiting();
      this.changes.tell();
    }
    this.move();
  }

  /** The visitor scrolled past the part of the page where the product is for sale. */
  offerProduct(product: Fields) {
    if (!this.isDismissed) {
      this.offer = { kind: "product", product };
      this.move();
    }
  }

  withdraw() {
    this.offer = undefined;
    if (this.current?.kind === "product") {
      this.leave();
    }
  }

  dismiss() {
    this.isDismissed = true;
    this.withdraw();
  }

  private wait(time: number, work: () => void) {
    this.timer?.abort();
    this.timer = nestedController(this.signal);
    later(this.timer.signal, time, work);
  }

  /** While a product is offered, each notice shows for a while above it. */
  private passWaiting() {
    if (this.waiting.length > 0) {
      this.wait(bubbleTime, () => {
        this.waiting.shift();
        this.changes.tell();
        this.passWaiting();
      });
    }
  }

  private move() {
    if (this.isBusy) {
      return;
    }
    const offer = this.canOffer ? this.offer : undefined;
    const notice = offer ?? this.waiting.shift();
    if (!notice) {
      return;
    }
    if (offer) {
      this.offer = undefined;
    }
    this.isBusy = true;
    if (notice.kind === "cart") {
      this.wait(pause, () => this.rest());
    } else {
      this.show(notice);
    }
  }

  private rest() {
    this.isBusy = false;
    this.move();
  }

  private show(notice: Notice) {
    this.current = notice;
    this.isLeaving = false;
    const time = times.get(notice.kind);
    if (time === undefined) {
      this.passWaiting();
    } else {
      this.wait(time, () => this.leave());
    }
    this.changes.tell();
  }

  private leave() {
    if (this.isLeaving) {
      return;
    }
    this.isLeaving = true;
    this.changes.tell();
    this.wait(leavingTime, () => {
      this.current = undefined;
      this.isLeaving = false;
      this.changes.tell();
      this.wait(pause, () => this.rest());
    });
  }
}
