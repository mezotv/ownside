import { installOnce } from "@ownside/core/client";
import { installations as createRegistry } from "@ownside/core/lifecycle";
import { fieldsOf } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import type { Observation } from "./api-types.js";
import { createClient } from "./client.js";
import type { FullStoryOptions } from "./client.js";
import { installGlobal } from "./global.js";
import type { Globals, InstallOptions } from "./global.js";

export type { FullStoryOptions } from "./client.js";
export type { InstallOptions } from "./global.js";
export type { FullStoryApi } from "./stub.js";

/** Types for properties whose values do not show them, such as `{ total: "real" }`. */
export interface PropertyOptions {
  schema?: Fields;
}
export type SessionFormat = "all" | "id" | "url" | "url.now";

/** Record sessions and events for one Fullstory organization. */
export const createFullStory = ({
  consent = true,
  ...options
}: FullStoryOptions) => {
  const client = createClient(options);
  const run = (name: string, argument?: Value) => {
    client.run([name, argument, undefined, undefined, undefined, 2]);
  };
  client.consent(consent);
  return {
    /** Forget who the visitor is and begin a new session. */
    anonymize: () => run("setIdentity", { anonymous: true }),
    consent: client.consent,
    dispose: client.dispose,
    flush: client.flush,
    /** Resolve to a link to the replay, or to the IDs of the session. */
    getSession: async (format: SessionFormat = "url") =>
      await client.ask("getSession", { format }),
    /** Join the sessions of a user. Another user begins a new session. */
    identify: (
      uid: string,
      properties?: Fields,
      { schema }: PropertyOptions = {}
    ) =>
      run("setIdentity", {
        uid,
        ...(properties && { properties, schema }),
      }),
    /** Add a message to the console of the replay. */
    log: (message: string, level = "log") =>
      run("log", { level, msg: message }),
    /** Learn about starts, stops, uploads and changes of the visitor. Returns a function that ends this. */
    observe: (
      type: "internal/bundle" | "internal/user" | "shutdown" | "start",
      listener: (observation: Observation) => void
    ) => {
      let disconnect: (() => void) | undefined;
      let ended = false;
      client.run([
        "observe",
        { callback: listener, type },
        undefined,
        (handle) => {
          // SAFETY: This command always answers with a handle.
          ({ disconnect } = handle as { disconnect: () => void });
          if (ended) {
            disconnect();
          }
        },
        undefined,
        2,
      ]);
      return () => {
        ended = true;
        disconnect?.();
      };
    },
    /** Start again after `shutdown`. */
    restart: () => run("restart"),
    /** Show or hide the elements that the account only records with consent. */
    setElementConsent: (granted: boolean) =>
      run("setIdentity", { consent: granted }),
    /** Describe the page, for example with a `pageName`. */
    setPageProperties: (properties: Fields, { schema }: PropertyOptions = {}) =>
      run("setProperties", { properties, schema, type: "page" }),
    setUserProperties: (properties: Fields, { schema }: PropertyOptions = {}) =>
      run("setProperties", { properties, schema, type: "user" }),
    shutdown: () => run("shutdown"),
    /** Start a recording that waits because of `captureOnStartup: false`. */
    start: () => run("start"),
    track: (
      name: string,
      properties: Fields = {},
      { schema }: PropertyOptions = {}
    ) =>
      run("trackEvent", {
        name,
        properties,
        ...(schema && { schema: fieldsOf(schema) }),
      }),
  };
};
export type FullStory = ReturnType<typeof createFullStory>;

const installations = createRegistry<
  Globals,
  ReturnType<typeof installGlobal>
>();

/** Replace the script of the Fullstory snippet, including the queue of its `FS` function. */
export const installFullStory = (options: InstallOptions = {}) => {
  // SAFETY: The globals of the snippet are optional, and their types are checked when they are read.
  const host = window as Globals;
  return installOnce(installations, host, () => installGlobal(host, options));
};
