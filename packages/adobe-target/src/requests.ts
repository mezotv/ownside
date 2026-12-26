import { listOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import {
  isEmpty,
  mergeInto,
  recordAt,
  usableOverrides,
  valueAt,
} from "./data.js";
import type { SdkEvent } from "./event.js";

/** Replace datastream settings for one request. */
export interface ConfigOverrides extends Fields {
  datastreamId?: string;
}
export interface RequestOptions {
  /** The endpoint, for requests other than events. */
  action?: string;
  content?: Fields;
  events?: SdkEvent[];
  /** The member that holds the identity map. */
  identityPath?: string;
  overrides?: (ConfigOverrides | undefined)[];
  subPath?: string;
}

/** A request to the Edge Network, from its first draft until it is sent. */
export const createRequest = ({
  action,
  content = {},
  events = [],
  identityPath = "xdm.identityMap",
  overrides = [],
  subPath = "",
}: RequestOptions) => {
  let datastreamId: string | undefined;
  for (const [index, settings = {}] of overrides.entries()) {
    const { datastreamId: selected, ...rest } = settings;
    // Only a single command can select another datastream.
    if (index > 0 && selected) {
      datastreamId = selected;
    }
    const applied = index === 0 ? settings : rest;
    if (!isEmpty(applied)) {
      const usable = usableOverrides(applied);
      Object.assign(recordAt(content, "meta.configOverrides"), usable);
    }
  }
  const request = {
    get action() {
      return action ?? (request.beacon ? "collect" : "interact");
    },
    addIdentity(namespace: string, identity: Fields) {
      const identities = recordAt(content, identityPath);
      identities[namespace] = [...listOf(identities[namespace]), identity];
    },
    /** Without a known visitor the response is needed, so a beacon cannot work. */
    get beacon() {
      return (
        !action &&
        request.identified &&
        events.some(({ unloading }) => unloading)
      );
    },
    body: (): Fields => ({
      ...content,
      ...(events.length > 0 && {
        events: events.map((event) => event.content()),
      }),
    }),
    datastreamId,
    events,
    hasIdentity: (namespace: string) =>
      valueAt(content, `${identityPath}.${namespace}`) !== undefined,
    id: crypto.randomUUID(),
    /** Whether the visitor already has an ID cookie. */
    identified: false,
    merge: (path: string, value: Fields) => {
      mergeInto(recordAt(content, path), value);
    },
    subPath,
    /** Use the domain that can read Adobe's cross-site visitor ID. */
    thirdParty: false,
  };
  return request;
};
export type EdgeRequest = ReturnType<typeof createRequest>;
