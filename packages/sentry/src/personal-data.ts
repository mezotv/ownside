import type { TypedAttributes } from "./attributes.js";
import type { Client } from "./client.js";
import type { Attributes } from "./events.js";
import type { DataCollectionInput } from "./options.js";

/** Collection settings that leave out everything that can identify a visitor. */
export const anonymousCollection: DataCollectionInput = {
  cookies: false,
  databaseQueryData: false,
  frameContextLines: 0,
  genAI: { inputs: false, outputs: false },
  graphQL: { document: false, variables: false },
  httpBodies: [],
  httpHeaders: false,
  queues: false,
  stackFrameVariables: false,
  urlQueryParams: false,
  userInfo: false,
};

const removeUser = (attributes: Attributes | TypedAttributes | undefined) => {
  for (const key of Object.keys(attributes ?? {})) {
    if (key.startsWith("user.")) {
      Reflect.deleteProperty(attributes ?? {}, key);
    }
  }
};

/** Remove the user from everything this client sends. */
export const withholdUser = (client: Client) => {
  client.on("beforeSendEvent", (event) => {
    delete event.user;
    // Spans of a transaction keep their attributes in the event.
    removeUser(event.contexts?.trace?.data);
    for (const { data } of event.spans ?? []) {
      removeUser(data);
    }
  });
  // Replays are sent on their own path, without the hook for other events.
  client.on("postprocessEvent", (event) => {
    if (event.type === "replay_event") {
      delete event.user;
    }
  });
  client.on("beforeSendSession", (session) => {
    delete session.did;
    delete session.ipAddress;
  });
  // This runs after shared attributes and the page's own callbacks were applied.
  client.on("beforeSendAttributes", removeUser);
  client.on("processSpan", ({ attributes }) => removeUser(attributes));
  client.on("beforeCaptureLog", ({ attributes }) => removeUser(attributes));
  client.on("processMetric", ({ attributes }) => removeUser(attributes));
};
