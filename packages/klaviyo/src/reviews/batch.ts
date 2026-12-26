import { every } from "@ownside/core/client";
import type { Fields } from "@ownside/core/values";

import type { Metric } from "../api.js";
import type { Reporter } from "./reporter.js";
import { pageDetails } from "./visitor.js";

const mostWaiting = 100;
const interval = 10_000;

/** How long and how far in view a part has to be before it counts as seen. */
const review = { delay: 3000, options: { threshold: 0.5 } };
const panel = { delay: 3000, options: { rootMargin: "-200px" } };
const carousel = { delay: 3000, options: { rootMargin: "-100px" } };
const impressions = {
  "impression.carouselReview": carousel,
  "impression.carouselWidget": carousel,
  "impression.question": review,
  "impression.questionsPanel": panel,
  "impression.review": review,
  "impression.reviewImage": { delay: 2000, options: { threshold: 0.2 } },
  "impression.reviewsPanel": panel,
  "impression.reviewsWidget": panel,
  "impression.starsWidget": { delay: 2000, options: { threshold: 1 } },
  "impression.storeReviewsPanel": panel,
} satisfies Record<
  string,
  { delay: number; options: IntersectionObserverInit }
>;
export type Impression = keyof typeof impressions;

const classesOf = (node: Element | null): string | null =>
  node?.closest("[class]:not([class=''])")?.getAttribute("class") ?? null;

type Read = () => Fields;

/** Reports of one block. They go out together every ten seconds. */
export class Batch {
  private readonly reporter: Reporter;
  private readonly signal: AbortSignal;
  private waiting: Metric[] = [];

  constructor(reporter: Reporter, signal: AbortSignal) {
    this.reporter = reporter;
    this.signal = signal;
    const flush = () => this.flush();
    every(signal, interval, flush);
    window.addEventListener("beforeunload", flush, { signal });
  }

  flush() {
    if (this.waiting.length > 0) {
      this.reporter.send(this.waiting.splice(0));
    }
  }

  add(metric: string, details: Fields) {
    this.waiting.push({
      event_details: { ...pageDetails(), ...details },
      log_to_metrics_service: true,
      log_to_s3: true,
      log_to_statsd: true,
      metric,
      metric_service_event_name: metric,
    });
    if (this.waiting.length >= mostWaiting) {
      this.flush();
    }
  }

  private record(metric: string, details: Fields) {
    const { className, ...others } = details;
    this.add(metric, {
      ...others,
      ...this.reporter.compare(metric, details),
      ...(className !== undefined && { class_name: className }),
    });
  }

  /** Count a block once per page and content. */
  view(metric: string, details: Fields) {
    if (this.reporter.isFirst(metric, details)) {
      this.record(metric, details);
    }
  }

  click(
    node: HTMLElement,
    metric: string,
    read: Read,
    signal: AbortSignal = this.signal
  ) {
    node.addEventListener(
      "click",
      ({ target }) => {
        this.record(metric, {
          ...read(),
          ...(target instanceof HTMLElement && {
            className: classesOf(target),
          }),
        });
      },
      { signal }
    );
  }

  /** Count each time that the visitor stays with a part. */
  impression(
    node: HTMLElement,
    metric: Impression,
    read: Read,
    signal: AbortSignal = this.signal
  ) {
    if (signal.aborted) {
      return;
    }
    const { delay, options } = impressions[metric];
    let timer: ReturnType<typeof setTimeout> | undefined;
    const observer = new IntersectionObserver((entries) => {
      for (const { isIntersecting } of entries) {
        if (isIntersecting) {
          timer ??= setTimeout(() => this.record(metric, read()), delay);
        } else {
          clearTimeout(timer);
          timer = undefined;
        }
      }
    }, options);
    observer.observe(node);
    signal.addEventListener(
      "abort",
      () => {
        clearTimeout(timer);
        observer.disconnect();
      },
      { once: true }
    );
  }
}
