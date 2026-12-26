import { later } from "@ownside/core/client";
import { observeRoutes } from "@ownside/core/page";
import type { Fields } from "@ownside/core/values";

import { innermost, isInert } from "./clickable.js";
import { observeDeadClicks } from "./dead-clicks.js";
import { describeInteraction } from "./elements.js";
import { currentUrl } from "./environment.js";
import type { Logger } from "./logger.js";
import type {
  AutocaptureOptions,
  PageViews,
  RageClickOptions,
} from "./options.js";

export interface CaptureHost {
  readonly config: {
    autocapture: boolean | AutocaptureOptions;
    record_heatmap_data: boolean;
    track_pageview: PageViews;
  };
  readonly logger: Logger;
  /** Whether a recording that collects heatmap data is running. */
  /** Null when nothing is being recorded. */
  isHeatmap: () => boolean | null;
  track: (event: string, properties: Fields, transport?: string) => void;
  /** Returns whether the page view was accepted. */
  trackPage: (properties: Fields) => boolean;
}
const enabled = {
  allow_selectors: [],
  allow_url_regexes: [],
  block_attrs: [],
  block_element_callback: null,
  block_selectors: [],
  block_url_regexes: [],
  capture_extra_attrs: [],
  capture_text_content: false,
  click: true,
  dead_click: true,
  input: true,
  page_leave: false,
  pageview: "full-url",
  rage_click: true,
  scroll: true,
  scroll_capture_all: false,
  scroll_depth_percent_checkpoints: [25, 50, 75, 100],
  submit: true,
} satisfies AutocaptureOptions;
const marker = { $mp_autocapture: true };

const viewportHeight = () =>
  Math.max(document.documentElement.clientHeight, window.innerHeight || 0);
const pathOf = (address: string) => address.split("#")[0]?.split("?")[0];
const isNewPage = (kind: PageViews, address: string, last: string) => {
  switch (kind) {
    case "full-url": {
      return address !== last;
    }
    case "url-with-path": {
      return pathOf(address) !== pathOf(last);
    }
    case "url-with-path-and-query-string": {
      return address.split("#")[0] !== last.split("#")[0];
    }
    default: {
      return false;
    }
  }
};
const settingsOf = <Settings extends object>(
  option: boolean | Settings | undefined
): Partial<Settings> | undefined =>
  option === true ? {} : option || undefined;

const createRageDetector = () => {
  let clicks: { at: number; left: number; top: number }[] = [];
  return (event: MouseEvent, options: RageClickOptions) => {
    if (options.interactive_elements_only) {
      const target = innermost(event);
      if (!target || isInert(target)) {
        return false;
      }
    }
    const click = { at: Date.now(), left: event.pageX, top: event.pageY };
    const last = clicks.at(-1);
    const continues =
      last !== undefined &&
      click.at - last.at < (options.timeout_ms || 1000) &&
      Math.hypot(click.left - last.left, click.top - last.top) <
        (options.threshold_px || 30);
    clicks = continues ? [...clicks, click] : [click];
    if (clicks.length < (options.click_count || 4) || !continues) {
      return false;
    }
    clicks = [];
    return true;
  };
};
/** Run after scrolling has stopped. */
const onScrollEnd = (signal: AbortSignal, task: () => void) => {
  if (Reflect.has(window, "onscrollend")) {
    window.addEventListener("scrollend", task, { signal });
    return;
  }
  let cancel: (() => void) | undefined;
  window.addEventListener(
    "scroll",
    () => {
      cancel?.();
      cancel = later(signal, 100, task);
    },
    { signal }
  );
};

/** Report page views and, when autocapture is on, what visitors do on the page. */
export const startAutocapture = (host: CaptureHost, signal: AbortSignal) => {
  const { config, logger } = host;
  const options: AutocaptureOptions = config.autocapture
    ? { ...enabled, ...settingsOf(config.autocapture) }
    : {};
  const heatmaps = config.record_heatmap_data;
  const pageViews =
    (config.autocapture ? options.pageview : config.track_pageview) ?? false;
  // The pinned release reports only the first page when the value is `true`.
  const kind = pageViews;
  const rageOptions = settingsOf(options.rage_click);
  const deadOptions = settingsOf(options.dead_click);
  const isExcluded = () => {
    const address = currentUrl();
    const allowed = options.allow_url_regexes ?? [];
    const listed = (rules: RegExp[]) =>
      rules.some((rule) => address.search(rule) !== -1);
    return allowed.length > 0
      ? !listed(allowed)
      : listed(options.block_url_regexes ?? []);
  };
  const report = (event: Event, name: string, isWanted: boolean) => {
    if (isExcluded()) {
      return;
    }
    const properties = describeInteraction(
      event,
      options,
      logger,
      host.isHeatmap() === true && !isWanted
    );
    if (properties) {
      host.track(name, { ...properties, ...marker });
    }
  };

  let reached = 0;
  const watchPages = () => {
    let last = "";
    const view = () => {
      if (host.trackPage(marker)) {
        last = currentUrl();
      }
    };
    if ((kind || host.isHeatmap()) && !isExcluded()) {
      view();
    }
    observeRoutes(signal, ["push", "replace", "pop", "hash"], () => {
      const address = currentUrl();
      const rule = kind || (host.isHeatmap() === true && "full-url");
      if (!isExcluded() && isNewPage(rule, address, last)) {
        if (pathOf(address) !== pathOf(last)) {
          reached = 0;
        }
        view();
      }
    });
  };
  const watchScrolling = () => {
    const checkpoints = (
      options.scroll_depth_percent_checkpoints ?? []
    ).toSorted((left, right) => left - right);
    onScrollEnd(signal, () => {
      if (isExcluded()) {
        return;
      }
      const height = document.body.scrollHeight;
      const depth = Math.round(
        (window.scrollY / (height - window.innerHeight)) * 100
      );
      const checkpoint = checkpoints.findLast(
        (value) => depth >= value && value > reached
      );
      const properties: Fields = {
        $scroll_height: height,
        $scroll_percentage: depth,
        $scroll_top: window.scrollY,
        ...marker,
      };
      if (checkpoint !== undefined) {
        reached = checkpoint;
        properties.$scroll_checkpoint = checkpoint;
      }
      if (options.scroll_capture_all || checkpoint !== undefined) {
        host.track("$mp_scroll", properties);
      }
    });
  };
  const watchLeaving = () => {
    let address = currentUrl();
    let deepest = heatmaps ? viewportHeight() : 0;
    let height = 0;
    let left = false;
    const measure = () => {
      height = document.body.scrollHeight;
    };
    if (heatmaps) {
      onScrollEnd(signal, () => {
        if (!isExcluded()) {
          deepest = Math.max(deepest, viewportHeight() + window.scrollY);
          measure();
        }
      });
    }
    const leave = (type: string) => {
      if (left || !(options.page_leave || host.isHeatmap())) {
        return;
      }
      left = true;
      const view = viewportHeight();
      const fits = height <= view;
      host.track(
        "$mp_page_leave",
        {
          $captured_for_heatmap: host.isHeatmap(),
          $current_url: address || currentUrl(),
          $event_type: type,
          $fold_line_percentage: fits ? 100 : Math.round((view / height) * 100),
          $max_scroll_percentage: fits
            ? 100
            : Math.round((Math.max(deepest - view, 0) / (height - view)) * 100),
          $max_scroll_view_depth: deepest,
          $scroll_height: height,
          $viewportHeight: view,
          $viewportWidth: Math.max(
            document.documentElement.clientWidth,
            window.innerWidth || 0
          ),
          ...marker,
        },
        "sendBeacon"
      );
    };
    window.addEventListener("load", measure, { signal });
    observeRoutes(signal, ["push", "replace", "pop", "hash"], () => {
      const next = currentUrl();
      if (!isExcluded() && next !== address) {
        leave("mp_locationchange");
        address = next;
        deepest = viewportHeight();
        measure();
        left = false;
      }
    });
    document.addEventListener(
      "visibilitychange",
      ({ type }) => {
        if (document.hidden) {
          leave(type);
        }
      },
      { signal }
    );
  };

  const capture = { capture: true, signal };
  if (kind || heatmaps) {
    watchPages();
  }
  if (options.click || heatmaps) {
    window.addEventListener(
      "click",
      (event) => {
        if (options.click || host.isHeatmap()) {
          report(event, "$mp_click", Boolean(options.click));
        }
      },
      capture
    );
  }
  if (deadOptions || heatmaps) {
    const follow = observeDeadClicks(signal, (event) =>
      report(event, "$mp_dead_click", deadOptions !== undefined)
    );
    window.addEventListener(
      "click",
      (event) => {
        if ((deadOptions || host.isHeatmap()) && !isExcluded()) {
          follow(event, deadOptions?.timeout_ms || 500);
        }
      },
      capture
    );
  }
  if (options.input) {
    window.addEventListener(
      "change",
      (event) => report(event, "$mp_input_change", true),
      capture
    );
  }
  if (options.scroll) {
    watchScrolling();
  }
  if (options.submit) {
    window.addEventListener(
      "submit",
      (event) => report(event, "$mp_submit", true),
      capture
    );
  }
  if (rageOptions || heatmaps) {
    const isRage = createRageDetector();
    window.addEventListener(
      "click",
      (event) => {
        if (
          (rageOptions || host.isHeatmap()) &&
          !isExcluded() &&
          isRage(event, rageOptions ?? {})
        ) {
          report(event, "$mp_rage_click", rageOptions !== undefined);
        }
      },
      capture
    );
  }
  if (options.page_leave || heatmaps) {
    watchLeaving();
  }
};
