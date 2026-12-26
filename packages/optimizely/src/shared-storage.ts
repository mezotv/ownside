import { later } from "@ownside/core/client";
import { fieldsOf, isNumber, isText, parseFields } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import type { Runtime, SharedStorage } from "./runtime.js";
import { isForeign, localData } from "./storage-keys.js";
import {
  currentVisitorId,
  isOwnKey,
  keepVisitorId,
  loadForeignData,
} from "./visitor.js";

const waitLimit = 1000;
const sessionName = "session_state";
interface Message extends Fields {
  key?: string;
  type: "DELETE" | "GET" | "GETALL" | "PUT";
  value?: string;
  visitorId?: string;
}

const addFrame = async (signal: AbortSignal, url: string) => {
  signal.throwIfAborted();
  const { promise, resolve } = Promise.withResolvers<Window>();
  const frame = document.createElement("iframe");
  frame.src = url;
  frame.hidden = true;
  frame.tabIndex = -1;
  frame.title = "Optimizely Internal Frame";
  frame.style.display = "none";
  frame.height = "0";
  frame.width = "0";
  frame.addEventListener(
    "load",
    () => {
      if (frame.contentWindow) {
        resolve(frame.contentWindow);
      }
    },
    { once: true, signal }
  );
  signal.addEventListener("abort", () => frame.remove(), { once: true });
  document.body.append(frame);
  return await promise;
};
const problemWith = (id: Fields[string], next: number) => {
  if (!isNumber(id)) {
    return "Message ID is not a number";
  }
  if (id >= next) {
    return "Message ID is greater than expected";
  }
  return id < 0 ? "Message ID is negative" : undefined;
};

/** Exchange messages with the storage page of the Optimizely account. */
const openChannel = (runtime: Runtime, origin: string, path: string) => {
  const { events, shared, signal } = runtime;
  const answers = new Map<number, (response: Fields) => void>();
  const waiting: string[] = [];
  let next = 0;
  let target: Window | undefined;
  const fail = (reason: string) => {
    const error = new Error(reason);
    error.name = "XDomainStorageError";
    events.fail(error, null, true);
  };
  const receive = (event: MessageEvent<Fields[string]>) => {
    const { data, origin: sender, source } = event;
    if (sender !== origin || source !== target || !isText(data)) {
      return;
    }
    const message = parseFields(data);
    if (!message) {
      return;
    }
    const { id, response, type } = message;
    if (type === "ERROR") {
      shared.disabled = true;
      fail(`Shared storage failed: ${String(response)}`);
      return;
    }
    if (type === "SYNC") {
      const { key, value } = fieldsOf(response);
      if (isText(key) && isText(value) && isOwnKey(runtime, key)) {
        localData.write(key, value);
      }
      return;
    }
    const problem = problemWith(id, next);
    if (problem) {
      fail(problem);
      return;
    }
    const answer = answers.get(Number(id));
    answers.delete(Number(id));
    answer?.(fieldsOf(response));
  };
  window.addEventListener("message", receive, { signal });
  const send = (message: Message) => {
    const { promise, resolve } = Promise.withResolvers<Fields>();
    const id = next;
    next += 1;
    const isLocal =
      (message.type === "GET" || message.type === "PUT") &&
      !message.key?.includes(sessionName);
    const text = JSON.stringify({ ...message, id, use_cookie: !isLocal });
    answers.set(id, resolve);
    if (!target) {
      waiting.push(text);
    } else if (!shared.disabled) {
      target.postMessage(text, origin);
    }
    return promise;
  };
  return {
    async open() {
      target = await addFrame(signal, origin + path);
      shared.isLoaded = true;
      if (!shared.disabled) {
        for (const text of waiting.splice(0)) {
          target.postMessage(text, origin);
        }
      }
    },
    send,
  };
};

const visitorIn = (key: string, origin: string, namespace: string) => {
  const end = key.indexOf("$$");
  const isKnown =
    end !== -1 &&
    key.includes(origin) &&
    key.includes("_") &&
    key.slice(end).includes(namespace);
  return isKnown ? key.slice(key.indexOf("_") + 1, end) : undefined;
};
/** Continue with the visitor ID of the first origin that knows one. */
const adoptVisitor = (runtime: Runtime, keys: string[]) => {
  const { catalog, shared } = runtime;
  if (catalog.visitorIdLocator || !shared.origins) {
    return;
  }
  const [id] = shared.origins.flatMap((origin) =>
    keys.flatMap((key) => visitorIn(key, origin, catalog.namespace) ?? [])
  );
  if (id) {
    keepVisitorId(runtime, id);
  }
};

/**
 * Share visitor data between the origins of an account. This opens a page that
 * Optimizely hosts for the account, so applications have to ask for it.
 */
export const connectStorage = async (
  runtime: Runtime,
  onReady: () => void
): Promise<void> => {
  const { catalog, events, shared, signal, usage } = runtime;
  const account = `a${catalog.accountId}`;
  const channel = openChannel(
    runtime,
    `https://${account}.cdn.optimizely.com`,
    `/client_storage/${account}.html`
  );
  const connection: SharedStorage = {
    remove(visitorId) {
      void channel.send({ type: "DELETE", visitorId });
    },
    store(key, value) {
      void channel.send({ key, type: "PUT", value });
    },
  };
  const isReturning = Boolean(currentVisitorId(runtime));
  const isNewHere = isReturning && !localData.keys().length;
  const isWaiting = shared.origins !== null;
  const all = channel.send({ type: "GETALL" });
  shared.connection = connection;
  const cancel = isWaiting ? later(signal, waitLimit, onReady) : undefined;
  if (!isWaiting) {
    onReady();
  }
  try {
    await channel.open();
    const entries = Object.entries(await all);
    if (signal.aborted) {
      return;
    }
    adoptVisitor(
      runtime,
      entries.map(([key]) => key)
    );
    for (const key of localData.keys()) {
      if (isForeign(key)) {
        localData.remove(key);
      }
    }
    for (const [key, value] of entries) {
      if (isText(value) && isOwnKey(runtime, key)) {
        localData.write(key, value);
      }
    }
    if (isNewHere) {
      usage.extras["xdAttempt"] = entries.length > 0;
    }
    loadForeignData(runtime);
    events.lifecycle("originsSynced");
  } catch (error) {
    if (isNewHere) {
      usage.extras["xdAttempt"] = false;
      usage.extras["xdError"] = String(error);
    }
    // Expected while the page waits for this data before it activates.
    runtime.log.debug("Shared data comes with the visitor", String(error));
    runtime.deferred.postVisitorProfileLoad.push(() =>
      events.lifecycle("originsSynced")
    );
  }
  if (cancel) {
    cancel();
    onReady();
  }
};
