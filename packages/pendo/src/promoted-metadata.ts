import type { Fields } from "@ownside/core/values";
import { fieldsOf, listOf, parseFields } from "@ownside/core/values";

import type { Context } from "./context.js";

const storeName = "__sg__";
const prefix = "agent__";
const kinds = ["visitor", "account", "parentAccount"] as const;
const groupOf = (kind: string) => `${kind.toLowerCase()}metadata`;

/** Some accounts want fields of the metadata on every event. */
export const promoteMetadata = ({
  config,
  hub,
  identity,
  metadata,
  signed,
  store,
}: Context) => {
  const chosen = listOf(
    config.value("promotedWebSDKMetadataConfigurations")
  ).map((item) => fieldsOf(item));
  if (chosen.length === 0) {
    return;
  }
  // Events that wait refer to the same record, so they get later values as well.
  const groups: Fields = {};
  const pick = (fields: Fields, kind: string): Fields =>
    Object.fromEntries(
      Object.entries(fields)
        .map(([name, value]) => [name.toLowerCase(), value] as const)
        .filter(([name]) =>
          chosen.some((item) => item.fieldName === name && item.kind === kind)
        )
        .map(([name, value]) => [`${prefix}${name}`, value])
    );
  const update = (described: Fields) => {
    const kept = identity.persists()
      ? parseFields(store.read(storeName))
      : undefined;
    const next = { ...groups };
    for (const kind of kinds.filter((name) =>
      chosen.some((item) => item.kind === name)
    )) {
      const group = groupOf(kind);
      if (kept && Object.keys(kept).length > 0 && !signed.current()) {
        const known = Object.fromEntries(
          Object.entries(fieldsOf(kept[group])).map(([name, value]) => [
            name.replace(prefix, ""),
            value,
          ])
        );
        next[group] = pick(known, kind);
      }
      const own = pick(fieldsOf(described[kind]), kind);
      if (Object.keys(own).length > 0) {
        next[group] = { ...fieldsOf(next[group]), ...own };
      }
    }
    Object.assign(groups, next);
    if (identity.persists()) {
      store.write(storeName, JSON.stringify(groups));
    }
  };
  hub.on("metadata", ({ options }) => update(options));
  hub.on("identify", ({ wasCleared }) => {
    if (wasCleared) {
      store.clear(storeName);
      for (const group of Object.keys(groups)) {
        Reflect.deleteProperty(groups, group);
      }
    }
  });
  hub.on("eventCaptured", ({ tracked }) => {
    if (Object.keys(groups).length === 0) {
      update(metadata.current());
    }
    if (Object.keys(groups).length === 0) {
      return;
    }
    if (tracked.type === "track") {
      tracked.props.__sg__ = groups;
    } else {
      tracked.eventProperties = {
        ...fieldsOf(tracked.eventProperties),
        __sg__: groups,
      };
    }
  });
};
