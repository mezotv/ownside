import type { Integrations } from "./context.js";
import { parseRemotePlugins } from "./destination.js";
import { everyEvent } from "./plugin.js";
import type { Plugin } from "./plugin.js";
import { fieldsOf, isFlag, isText } from "./values.js";
import type { Fields, Value } from "./values.js";

/** What the tracking plan says about an event. An unlisted event uses the default. */
export const isPlanned = (plan: Fields, entry: Fields) => {
  const { enabled } = entry;
  if (isFlag(enabled)) {
    return enabled;
  }
  return fieldsOf(plan.__default).enabled ?? true;
};

/**
 * Apply the integrations of the plan. What the page turned off can be the choice
 * of the visitor, so the plan cannot turn it on again.
 */
export const mergePlanned = (current: Integrations, planned: Fields) => ({
  ...current,
  ...Object.fromEntries(
    Object.entries(planned).filter(
      ([name, value]) =>
        value === false || (current[name] ?? current.All) !== false
    )
  ),
});

/** Block an event for everyone except the vendor, unless the page refused that too. */
export const blockAll = (current: Integrations, own: string) => ({
  ...current,
  All: false,
  [own]: current[own] !== false,
});

/** Name each subscription of a disabled destination, which has its own switch. */
const disabledActions = (
  entry: Fields,
  remotePlugins: Value,
  partialNames: boolean
) => {
  const integrations = fieldsOf(entry.integrations);
  const disabled = Object.keys(integrations).filter(
    (name) => integrations[name] === false
  );
  return Object.fromEntries(
    parseRemotePlugins(remotePlugins)
      .filter(({ creationName, name }) =>
        partialNames
          ? disabled.some(
              (other) => name.includes(other) || other.includes(name)
            )
          : disabled.includes(creationName)
      )
      .flatMap(({ name, settings: { subscriptions } }) =>
        (Array.isArray(subscriptions) ? subscriptions : []).map((item) => [
          `${name} ${String(fieldsOf(item).partnerAction)}`,
          false,
        ])
      )
  );
};

/** Apply the tracking plan. The vendor's own destination still gets blocked events. */
export const schemaFilter = (
  plan: Fields,
  remotePlugins: Value,
  own: string,
  /** Older versions match a destination when one name contains the other. */
  partialNames = false
): Plugin => {
  const { screen: _screen, ...hooks } = everyEvent((context) => {
    const { event, integrations } = context.event;
    if (isText(event) && event) {
      const entry = fieldsOf(plan[event]);
      context.updateEvent(
        "integrations",
        isPlanned(plan, entry)
          ? {
              ...mergePlanned(integrations, fieldsOf(entry.integrations)),
              ...disabledActions(entry, remotePlugins, partialNames),
            }
          : blockAll(integrations, own)
      );
    }
    return context;
  });
  return {
    isLoaded: () => true,
    load: () => Promise.resolve(),
    name: "Schema Filter",
    type: "before",
    version: "0.1.0",
    ...hooks,
  };
};
