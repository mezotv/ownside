export type LoadState =
  | "loading"
  | "dom-interactive"
  | "dom-content-loaded"
  | "complete";

// These interfaces cover entry types that are missing from the TypeScript DOM library.
export interface LayoutShiftSource {
  readonly currentRect: DOMRectReadOnly;
  readonly node?: Node | null;
  readonly previousRect: DOMRectReadOnly;
}
export interface LayoutShiftEntry extends PerformanceEntry {
  readonly entryType: "layout-shift";
  readonly hadRecentInput: boolean;
  readonly sources?: readonly LayoutShiftSource[];
  readonly value: number;
}
export interface PaintEntry extends PerformanceEntry {
  readonly entryType: "paint";
  readonly navigationId?: number;
}
export interface LargestPaintEntry extends LargestContentfulPaint {
  readonly entryType: "largest-contentful-paint";
}
export interface InteractionPaintEntry extends PerformanceEntry {
  readonly entryType: "interaction-contentful-paint";
  readonly interactionId?: number;
  readonly largestContentfulPaint?: LargestPaintEntry | null;
}
export interface SoftNavigationEntry extends PerformanceEntry {
  readonly entryType: "soft-navigation";
  readonly getLargestInteractionContentfulPaint?: () => InteractionPaintEntry | null;
  readonly interactionId?: number;
  readonly navigationId: number;
  readonly paintTime?: number;
  readonly presentationTime?: number;
}
export interface EventEntry extends PerformanceEventTiming {
  readonly entryType: "event" | "first-input";
  readonly targetSelector?: string;
}
export interface AnimationFrameScript extends PerformanceEntry {
  readonly forcedStyleAndLayoutDuration: number;
}
export interface AnimationFrameEntry extends PerformanceEntry {
  readonly entryType: "long-animation-frame";
  readonly scripts: readonly AnimationFrameScript[];
  readonly styleAndLayoutStart: number;
}
export interface NavigationEntry extends PerformanceNavigationTiming {
  readonly activationStart?: number;
  readonly navigationId?: number;
}
export type VitalEntry =
  | AnimationFrameEntry
  | EventEntry
  | InteractionPaintEntry
  | LargestPaintEntry
  | LayoutShiftEntry
  | PaintEntry
  | SoftNavigationEntry;

export interface VitalsDocument extends Document {
  readonly prerendering?: boolean;
  readonly wasDiscarded?: boolean;
}

/** The navigation entry, unless the browser reports impossible response times. */
export const navigationEntry = (): NavigationEntry | undefined => {
  const [entry] = performance.getEntriesByType("navigation");
  if (!entry) {
    return;
  }
  // SAFETY: Entries requested by the "navigation" type are navigation timing entries.
  const navigation = entry as NavigationEntry;
  return navigation.responseStart > 0 &&
    navigation.responseStart < performance.now()
    ? navigation
    : undefined;
};

export const activationStart = () => navigationEntry()?.activationStart ?? 0;

/** How far the document had loaded at a time on the performance timeline. */
export const loadStateAt = (time: number): LoadState => {
  if (document.readyState === "loading") {
    return "loading";
  }
  const entry = navigationEntry();
  if (!entry) {
    return "complete";
  }
  const milestones: [number, LoadState][] = [
    [entry.domContentLoadedEventStart, "dom-interactive"],
    [entry.domComplete, "dom-content-loaded"],
  ];
  if (time < entry.domInteractive) {
    return "loading";
  }
  return (
    milestones.find(([reached]) => !reached || time < reached)?.[1] ??
    "complete"
  );
};

const selectorLimit = 100;
const selectorPart = (node: Node) => {
  if (!(node instanceof Element)) {
    return node.nodeName.toUpperCase().replace(/^#/u, "");
  }
  return node.id
    ? `#${node.id}`
    : [node.nodeName.toLowerCase(), ...[...node.classList].toSorted()].join(
        "."
      );
};

/** A short selector path such as `#main>div.card>img`. It stops at the closest element with an ID. */
export const describeNode = (start: Node) => {
  const parts: string[] = [];
  let length = 0;
  for (
    let node: Node | null = start;
    node && node.nodeType !== Node.DOCUMENT_NODE;
    node = node.parentNode
  ) {
    const part = selectorPart(node);
    // The separator counts toward the limit for every part after the first.
    if (parts.length && length + part.length > selectorLimit) {
      break;
    }
    parts.unshift(part);
    length += part.length + 1;
    if (node instanceof Element && node.id) {
      break;
    }
  }
  return parts.join(">");
};
