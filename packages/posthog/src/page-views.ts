import type { ScrollExtent } from "./scroll.js";
import { clamp } from "./values.js";
import type { Properties } from "./values.js";

interface PageView {
  id: string;
  path: string;
  time: Date;
}

const share = (value: number, whole: number) =>
  whole > 1 ? clamp(value / whole, 0, 1) : 1;

const describeScroll = (extent: ScrollExtent): Properties => {
  const lastContent = Math.ceil(extent.lastContent);
  const lastScroll = Math.ceil(extent.lastScroll);
  const maxContent = Math.ceil(extent.maxContent);
  const maxScroll = Math.ceil(extent.maxScroll);
  const content = Math.ceil(extent.contentHeight);
  const height = Math.ceil(extent.scrollHeight);
  return {
    $prev_pageview_last_content: lastContent,
    $prev_pageview_last_content_percentage: share(lastContent, content),
    $prev_pageview_last_scroll: lastScroll,
    $prev_pageview_last_scroll_percentage: share(lastScroll, height),
    $prev_pageview_max_content: maxContent,
    $prev_pageview_max_content_percentage: share(maxContent, content),
    $prev_pageview_max_scroll: maxScroll,
    $prev_pageview_max_scroll_percentage: share(maxScroll, height),
  };
};

interface ScrollSource {
  readonly extent: ScrollExtent | undefined;
  reset: () => void;
}

/** Connect each page view to the one before it. */
export class PageViews {
  readonly #scroll: ScrollSource;
  readonly #measuresScroll: () => boolean;
  #current: PageView | undefined;

  constructor(scroll: ScrollSource, measuresScroll: () => boolean) {
    this.#scroll = scroll;
    this.#measuresScroll = measuresScroll;
  }
  get id() {
    return this.#current?.id;
  }
  clear() {
    this.#current = undefined;
    this.#scroll.reset();
  }

  #describePrevious(time: Date, id?: string): Properties {
    const previous = this.#current;
    if (!previous) {
      return { $pageview_id: id };
    }
    const { extent } = this.#scroll;
    return {
      $pageview_id: id,
      $prev_pageview_duration:
        (time.getTime() - previous.time.getTime()) / 1000,
      $prev_pageview_id: previous.id,
      ...(extent && this.#measuresScroll() && describeScroll(extent)),
      ...(previous.path && { $prev_pageview_pathname: previous.path }),
    };
  }

  view(time: Date, id: string) {
    const properties = this.#describePrevious(time, id);
    this.#current = { id, path: location.pathname, time };
    this.#scroll.reset();
    return properties;
  }
  leave(time: Date) {
    return this.#describePrevious(time, this.id);
  }
  event(): Properties {
    return { $pageview_id: this.id };
  }
}
