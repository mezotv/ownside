import { quietly } from "@ownside/core/async";

import type { Engine } from "./engine.js";
import { createId } from "./identifiers.js";
import type { Identity } from "./identity.js";
import type {
  SegmentAnalytics,
  SegmentContext,
  SegmentOptions,
  SegmentPlugin,
} from "./options.js";
import { stored } from "./property-names.js";
import type { Properties } from "./values.js";

const isAnalytics = (
  given: SegmentAnalytics | SegmentOptions
): given is SegmentAnalytics => "register" in given;

const createPlugin = (
  engine: Engine,
  identity: Identity,
  { filterProperties }: Pick<SegmentOptions, "filterProperties">,
  initialId?: string
): SegmentPlugin => {
  let anonymousId = initialId;
  const filters = [filterProperties ?? []].flat();
  const filter = (properties: Properties) => {
    let current: Properties | null = { ...properties };
    try {
      for (const apply of filters) {
        current &&= apply(current);
      }
    } catch (error) {
      engine.log.error("filterProperties failed", String(error));
      return null;
    }
    return current;
  };
  const enrich = (context: SegmentContext, name: string) => {
    const { event } = context;
    if (!name || engine.signal.aborted) {
      return context;
    }
    const isInitial =
      anonymousId !== undefined &&
      event.anonymousId === anonymousId &&
      !event.userId;
    if (!isInitial) {
      if (!event.userId && event.anonymousId !== engine.distinctId) {
        identity.reset();
      }
      anonymousId = undefined;
    }
    if (event.userId && event.userId !== engine.distinctId) {
      identity.identify(event.userId);
    }
    const given = event.properties ?? {};
    const described = engine.describeEvent(name, given);
    const added =
      filters.length > 0
        ? filter(
            Object.fromEntries(
              Object.entries(described).filter(
                ([key]) => !Object.hasOwn(given, key)
              )
            )
          )
        : described;
    if (added) {
      event.properties = { ...added, ...given };
    }
    return context;
  };
  return {
    identify: (context) => enrich(context, "$identify"),
    isLoaded: () => true,
    load: async () => {
      // Nothing needs to load.
    },
    name: "PostHog JS",
    page: (context) => enrich(context, "$pageview"),
    screen: (context) => enrich(context, "$screen"),
    track: (context) => enrich(context, context.event.event),
    type: "enrichment",
    version: "1.0.0",
  };
};

/** Take the visitor from Segment, then add PostHog's properties to Segment's events. */
export const connectSegment = async (
  engine: Engine,
  identity: Identity,
  atStart = true
) => {
  const { segment } = engine.config;
  if (!segment) {
    return;
  }
  const options = isAnalytics(segment) ? { analytics: segment } : segment;
  const user = await options.analytics.user();
  const deviceId = () => user.anonymousId() || createId();
  engine.config.get_device_id = deviceId;
  const id = user.id();
  if (atStart && id) {
    engine.persistence.register({
      $device_id: deviceId(),
      distinct_id: id,
    });
    engine.persistence.set(stored.userState, "identified");
  }
  const initial = atStart ? undefined : user.anonymousId() || undefined;
  await quietly(
    options.analytics.register(createPlugin(engine, identity, options, initial))
  );
};
