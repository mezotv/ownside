import {
  copyValue,
  fieldsOf,
  isFields,
  isNumber,
  isText,
  textOf,
} from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import type { EventEntry } from "./api-types.js";
import { hashText } from "./hash.js";
import { placeholderUsers } from "./identity.js";
import { kinds, reasons } from "./kinds.js";
import { describeProperties } from "./properties.js";

export const scopes = ["document", "page", "user"] as const;
export type VariableScope = (typeof scopes)[number] | "session";

export interface PropertyChange {
  /** The name of an event, which has properties of its own. */
  event?: Value;
  properties: Value;
  schema?: Value;
  scope?: VariableScope;
  source: Fields;
  version: 1 | 2;
}

interface Kept {
  integration: string | undefined;
  type: Value;
  value: Value;
  version: 1 | 2;
}

export interface Applied {
  /** A new user ID. An empty text means that the user signed out. */
  appId?: string;
  events: EventEntry[];
  reidentified: boolean;
  /** What is known about the user is different now. */
  userChanged?: boolean;
}

const longestIntegration = 1024;
export const sourceEvent = (
  type: Value,
  entrypoint: string | undefined,
  { integration, userInitiated }: Fields = {}
): EventEntry => ({
  Args: [
    type,
    entrypoint,
    "dom",
    textOf(integration)?.slice(0, longestIntegration),
    Boolean(userInitiated),
  ],
  Kind: kinds.source,
});

const integrationOf = ({ integration }: Fields) =>
  integration === "fs" ? undefined : textOf(integration);

const describe = (
  { event, scope, source, version }: PropertyChange,
  properties: Fields,
  schema: Fields
): EventEntry => ({
  Args: [
    event ?? scope,
    JSON.stringify(properties),
    integrationOf(source),
    version,
    JSON.stringify(schema),
  ],
  Kind: event === undefined ? kinds.variables : kinds.event,
});

/** The user ID that the page passed, or nothing if it does not identify anybody. */
const readUid = (uid: Value) => {
  const text = isNumber(uid) && Number.isInteger(uid) ? String(uid) : uid;
  const trimmed = isText(text) ? text.trim() : "";
  return placeholderUsers.has(trimmed.toLowerCase()) ? undefined : trimmed;
};

/** What the page said about its visitor and about itself. */
export class Variables {
  readonly #document = new Map<string, Kept>();
  #page: EventEntry | undefined;
  #user: { properties: Fields; uid?: string | undefined } | undefined;

  /** Turn a change into events. `savedHash` identifies the user of the current session. */
  apply(change: PropertyChange, savedHash: string | undefined): Applied {
    const { event, properties, scope } = change;
    const nothing: Applied = { events: [], reidentified: false };
    if (
      event === undefined
        ? scope === "user" && !isFields(properties)
        : !isText(event)
    ) {
      return nothing;
    }
    const original = fieldsOf(properties);
    const given = { ...original };
    let appId: string | undefined;
    let reidentified = false;
    if (scope === "user" && "uid" in given) {
      if (given.uid === false) {
        delete given.uid;
        appId = "";
        reidentified = Boolean(savedHash);
      } else {
        appId = readUid(given.uid);
        if (appId === undefined) {
          return nothing;
        }
        given.uid = appId;
        reidentified =
          Boolean(savedHash) &&
          savedHash !== hashText(appId) &&
          savedHash !== appId;
      }
    }
    const types =
      change.version === 2
        ? fieldsOf(fieldsOf(change.schema).properties)
        : undefined;
    const described = describeProperties(given, types, original);
    if (scope === "document") {
      const changed = this.#keep(change, described);
      return changed
        ? {
            events: [describe(change, changed, described.schema)],
            reidentified: false,
          }
        : nothing;
    }
    const entry = describe(change, described.properties, described.schema);
    if (scope === "page") {
      this.#page = entry;
    }
    const userChanged =
      scope === "user" &&
      this.#remember(described.properties, appId, reidentified);
    const entrypoint =
      event === undefined ? scope === "user" && "setVars" : "event";
    return {
      ...(appId !== undefined && { appId }),
      events: [
        ...(entrypoint ? [sourceEvent("api", entrypoint, change.source)] : []),
        entry,
      ],
      reidentified,
      userChanged,
    };
  }

  /** The user as `getConfig` describes them. */
  get user() {
    return this.#user && copyValue<Fields>({ ...this.#user });
  }

  /** What each new page view must know again. */
  get kept(): EventEntry[] {
    const groups = new Map<
      string,
      { change: PropertyChange; properties: Fields; schema: Fields }
    >();
    for (const [
      name,
      { integration, type, value, version },
    ] of this.#document) {
      const key = `${integration ?? ""} ${version}`;
      const group = groups.get(key) ?? {
        change: {
          properties: undefined,
          scope: "document",
          source: { integration },
          version,
        },
        properties: {},
        schema: {},
      };
      groups.set(key, group);
      group.properties[name] = value;
      if (type) {
        group.schema[name] = type;
      }
    }
    return [
      ...[...groups.values()].map(({ change, properties, schema }) =>
        describe(change, properties, schema)
      ),
      ...(this.#page ? [this.#page] : []),
    ];
  }

  /** The variables of a page end with it, except when the recording only paused. */
  endPage(reason: number) {
    if (reason !== reasons.idle && reason !== reasons.size) {
      this.#page = undefined;
    }
  }

  /** Keep the variables of the document and return those that changed. */
  #keep(
    { source, version }: PropertyChange,
    { properties, schema }: { properties: Fields; schema: Fields }
  ) {
    const changed: Fields = {};
    for (const [name, value] of Object.entries(properties)) {
      const known = this.#document.get(name);
      if (!known || JSON.stringify(known.value) !== JSON.stringify(value)) {
        changed[name] = value;
        this.#document.set(name, {
          integration: integrationOf(source),
          type: schema[name],
          value,
          version,
        });
      }
    }
    return Object.keys(changed).length > 0 ? changed : undefined;
  }

  #remember(
    { uid: _uid, ...properties }: Fields,
    appId: string | undefined,
    reidentified: boolean
  ) {
    if (appId === "") {
      const wasKnown = this.#user !== undefined;
      this.#user = undefined;
      return wasKnown;
    }
    if (appId === undefined && Object.keys(properties).length === 0) {
      return false;
    }
    const before = reidentified ? undefined : this.#user;
    const uid = appId ?? before?.uid;
    this.#user = {
      ...(uid !== undefined && { uid }),
      properties: { ...before?.properties, ...properties },
    };
    return true;
  }
}
