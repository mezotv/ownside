import type { Client } from "./client.js";
import type { Attributes } from "./events.js";
import { names } from "./names.js";
import type { Integration } from "./options.js";
import { watchEntries } from "./performance-entries.js";
import { captureMetric } from "./telemetry.js";

interface ElementEntry extends PerformanceEntry {
  readonly identifier?: string;
  readonly renderTime?: number;
  readonly loadTime?: number;
  readonly id?: string;
  readonly element?: Element | null;
  readonly url?: string;
  readonly naturalWidth?: number;
  readonly naturalHeight?: number;
}
const report = (client: Client, entry: ElementEntry) => {
  if (!entry.identifier) {
    return;
  }
  const attributes: Attributes = {
    [names.origin]: "auto.ui.browser.element_timing",
    "ui.element.height": entry.naturalHeight || undefined,
    "ui.element.id": entry.id || undefined,
    "ui.element.identifier": entry.identifier,
    "ui.element.paint_type": entry.name || undefined,
    "ui.element.type": entry.element?.tagName.toLowerCase(),
    "ui.element.url": entry.url || undefined,
    "ui.element.width": entry.naturalWidth || undefined,
  };
  for (const [name, value = 0] of [
    ["ui.element.render_time", entry.renderTime],
    ["ui.element.load_time", entry.loadTime],
  ] as const) {
    if (value > 0) {
      captureMetric(client.hub, {
        attributes,
        name,
        type: "distribution",
        unit: "millisecond",
        value,
      });
    }
  }
};

/** Measure elements that carry an `elementtiming` attribute. */
export const elementTimingIntegration = (): Integration => ({
  name: "ElementTiming",
  setup(client) {
    watchEntries(client.hub, "element", (entries) => {
      for (const entry of entries) {
        report(client, entry);
      }
    });
  },
});
