import type { Value } from "@ownside/core/values";

import type { PixelSettings, Registry } from "./settings.js";

interface Tag {
  kind: number;
  pattern: RegExp;
  provider: number;
}
// This range spans every character from "_" to "s", exactly as in Snap's own patterns.
const gap = "[_-s]*";
const end = "(&|$)";
const tag = (provider: number, kind: number, source: string, flags = "i") => ({
  kind,
  pattern: new RegExp(source, flags),
  provider,
});
const google = "google-analytics\\.com/j/collect";
const meta = "facebook\\.com/tr.*[&?]ev=";
const known: Tag[] = [
  tag(1, 1, "google-analytics\\.com/analytics\\.js"),
  ...[
    { kind: 2, name: `page${gap}view` },
    { kind: 3, name: `(add|add${gap}to${gap}cart)` },
    { kind: 4, name: `(begin${gap})*checkout(${gap}arrow${gap}click)*` },
    { kind: 5, name: "(purchase|transaction)" },
    { kind: 6, name: `(registration|sign${gap}up)` },
  ].map(({ kind, name }) => tag(1, kind, `${google}.*[&?]t=${name}${end}`)),
  tag(1, 8, google, ""),
  tag(2, 1, "googletagmanager\\.com/gtag/js\\?id=DC-", ""),
  tag(2, 8, "analytics\\.google\\.com/g/collect", ""),
  tag(4, 1, `/fbevents\\.js${end}`, ""),
  ...[
    "PageView",
    "AddToCart",
    "InitiateCheckout",
    "Purchase",
    "CompleteRegistration",
    "AddPaymentInfo",
  ].map((name, index) => tag(4, index + 2, `${meta}${name}${end}`)),
  tag(4, 8, meta, ""),
  tag(5, 1, "analytics\\.tiktok\\.com/i18n/pixel/static", ""),
  tag(5, 8, "analytics\\.tiktok\\.com/api/v2/pixel", ""),
];

/** Note when other advertising tags on the page loaded or reported an event. */
export const observeTags = (
  signal: AbortSignal,
  registry: Registry,
  found: (timing: Value[]) => void
) => {
  const tags = [...known];
  let waiting: PixelSettings["tags"] = [];
  registry.arrived.subscribe(({ settings }) => {
    // Snap applies the patterns of one pixel when the settings of the next arrive.
    const ready = waiting;
    waiting = settings.tags;
    for (const { kind, pattern, provider } of ready) {
      try {
        const extra = tag(provider, kind, pattern, "");
        const repeated = tags.some(
          (item) =>
            item.provider === provider &&
            item.kind === kind &&
            item.pattern.source === extra.pattern.source
        );
        if (!repeated) {
          tags.push(extra);
        }
      } catch {
        // Skip an expression that this browser cannot read.
      }
    }
  });
  const inspect = (entries: PerformanceEntry[]) => {
    for (const { name, startTime } of entries) {
      const match =
        startTime > 0 &&
        tags.find(
          ({ kind, pattern, provider }) =>
            pattern.test(name) &&
            registry.using(`TP:${provider}`).length > 0 &&
            registry.using(`TP:${provider}:${kind}`).length > 0
        );
      if (match) {
        found([match.provider, match.kind, Math.round(startTime)]);
      }
    }
  };
  inspect(performance.getEntries());
  const observer = new PerformanceObserver((list) =>
    inspect(list.getEntries())
  );
  observer.observe({
    entryTypes: [...PerformanceObserver.supportedEntryTypes],
  });
  signal.addEventListener("abort", () => observer.disconnect(), {
    once: true,
  });
};
