import { later } from "@ownside/core/client";
import { fieldsOf, listOf, parseValue, textOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

const replyTimeout = 10_000;
const heartbeatEvery = 30_000;
const idleAfter = 20 * 60_000;
const reconnectDelays = [10, 50, 100, 150, 200, 250, 500, 1000, 2000];
const rejoinDelays = [1000, 2000, 5000];

export type Answer =
  | { status: "ok" | "error"; response: Fields }
  | { status: "timeout" };
interface Waiting {
  cancel: () => void;
  resolve: (answer: Answer) => void;
}
interface Topic {
  joined: boolean;
  joining?: Promise<Answer> | undefined;
  joinRef: string;
  parameters: () => Fields;
  tries: number;
}

/** The channel protocol (version 2.0.0) that Appcues uses on its socket. */
export const phoenixSocket = (signal: AbortSignal, endpoint: string) => {
  const waiting = new Map<string, Waiting>();
  const topics = new Map<string, Topic>();
  let socket: WebSocket | undefined;
  let opening: Promise<boolean> | undefined;
  let connection = new AbortController();
  let stopIdle: (() => void) | undefined;
  let reference = 0;
  let tries = 0;
  let suspended = false;

  const nextReference = () => {
    reference += 1;
    return String(reference);
  };
  const isOpen = () => socket?.readyState === 1;
  const write = (
    joinRef: string | null,
    ref: string,
    topic: string,
    event: string,
    payload: Fields
  ) => socket?.send(JSON.stringify([joinRef, ref, topic, event, payload]));

  const settle = (ref: string, answer: Answer) => {
    const entry = waiting.get(ref);
    waiting.delete(ref);
    entry?.cancel();
    entry?.resolve(answer);
  };
  const ask = (
    joinRef: string | null,
    ref: string,
    topic: string,
    event: string,
    payload: Fields
  ) => {
    const { promise, resolve } = Promise.withResolvers<Answer>();
    const cancel = later(signal, replyTimeout, () =>
      settle(ref, { status: "timeout" })
    );
    waiting.set(ref, { cancel, resolve });
    write(joinRef, ref, topic, event, payload);
    return promise;
  };

  const join = async (name: string, topic: Topic): Promise<Answer> => {
    topic.joinRef = nextReference();
    const { joinRef } = topic;
    const answer = await ask(
      joinRef,
      joinRef,
      name,
      "phx_join",
      topic.parameters()
    );
    if (topics.get(name) === topic && topic.joinRef === joinRef) {
      topic.joined = answer.status === "ok";
      if (topic.joined) {
        topic.tries = 0;
      }
    }
    return answer;
  };
  const rejoin = (name: string, topic: Topic) => {
    const delay = rejoinDelays[topic.tries] ?? 10_000;
    topic.tries += 1;
    later(signal, delay, () => {
      if (isOpen() && !topic.joined && topics.get(name) === topic) {
        void join(name, topic);
      }
    });
  };

  const receive = (text: string) => {
    const [joinRef, ref, name, event, payload] = listOf(parseValue(text));
    const topic = topics.get(textOf(name) ?? "");
    if (event === "phx_reply") {
      const { response, status } = fieldsOf(payload);
      settle(textOf(ref) ?? "", {
        response: fieldsOf(response),
        status: status === "ok" ? "ok" : "error",
      });
    } else if (topic && (!textOf(joinRef) || joinRef === topic.joinRef)) {
      if (event === "phx_close") {
        topics.delete(textOf(name) ?? "");
      } else if (event === "phx_error") {
        topic.joined = false;
        rejoin(textOf(name) ?? "", topic);
      }
    }
  };

  const close = () => {
    stopIdle?.();
    connection.abort();
    for (const topic of topics.values()) {
      topic.joined = false;
    }
    socket?.close();
    socket = undefined;
    opening = undefined;
  };
  const line = {
    beat() {
      // Set below.
    },
    reconnect() {
      // Set below.
    },
  };
  const beat = () => {
    later(connection.signal, heartbeatEvery, async () => {
      const current = connection;
      const answer = await ask("", nextReference(), "phoenix", "heartbeat", {});
      if (current.signal.aborted) {
        return;
      }
      if (answer.status === "timeout") {
        line.reconnect();
      } else {
        line.beat();
      }
    });
  };
  line.beat = beat;
  const keepOpen = () => {
    stopIdle?.();
    stopIdle = later(signal, idleAfter, close);
  };

  const connect = (): Promise<boolean> => {
    if (isOpen()) {
      keepOpen();
      return Promise.resolve(true);
    }
    if (opening) {
      return opening;
    }
    if (signal.aborted) {
      return Promise.resolve(false);
    }
    const { promise, resolve } = Promise.withResolvers<boolean>();
    opening = promise;
    connection = new AbortController();
    const { signal: open } = connection;
    let created: WebSocket;
    try {
      created = new WebSocket(`${endpoint}/websocket?vsn=2.0.0`);
    } catch {
      opening = undefined;
      return Promise.resolve(false);
    }
    socket = created;
    created.addEventListener(
      "open",
      () => {
        tries = 0;
        opening = undefined;
        keepOpen();
        beat();
        resolve(true);
      },
      { signal: open }
    );
    created.addEventListener(
      "message",
      ({ data }) => {
        receive(String(data));
      },
      { signal: open }
    );
    created.addEventListener(
      "close",
      ({ code }) => {
        const wasOpen = opening === undefined;
        close();
        resolve(false);
        if (code !== 1000 && !suspended && (wasOpen || topics.size > 0)) {
          line.reconnect();
        }
      },
      { signal: open }
    );
    return promise;
  };
  const reconnect = () => {
    close();
    const delay = reconnectDelays[tries] ?? 5000;
    tries += 1;
    later(signal, delay, async () => {
      if (await connect()) {
        for (const [name, topic] of topics) {
          if (!topic.joined) {
            void join(name, topic);
          }
        }
      }
    });
  };
  line.reconnect = reconnect;

  signal.addEventListener("abort", close, { once: true });
  window.addEventListener(
    "pagehide",
    () => {
      suspended = socket !== undefined;
      close();
    },
    { signal }
  );
  window.addEventListener(
    "pageshow",
    () => {
      if (suspended) {
        suspended = false;
        reconnect();
      }
    },
    { signal }
  );

  return {
    connect,
    isJoined: (name: string) => isOpen() && topics.get(name)?.joined === true,
    /** Join a topic, or answer at once when the page has already joined it. */
    async join(name: string, parameters: () => Fields): Promise<Answer> {
      const current = topics.get(name);
      if (isOpen() && current?.joined) {
        return { response: {}, status: "ok" };
      }
      if (isOpen() && current?.joining) {
        return await current.joining;
      }
      const topic: Topic = {
        joinRef: "",
        joined: false,
        parameters,
        tries: 0,
      };
      topics.set(name, topic);
      topic.joining = join(name, topic);
      const answer = await topic.joining;
      topic.joining = undefined;
      if (answer.status !== "ok" && topics.get(name) === topic) {
        topics.delete(name);
      }
      return answer;
    },
    async push(name: string, event: string, payload: Fields): Promise<Answer> {
      const topic = topics.get(name);
      if (!isOpen() || !topic?.joined) {
        return { status: "timeout" };
      }
      return await ask(topic.joinRef, nextReference(), name, event, payload);
    },
    /** Send without waiting for an answer. */
    tell(name: string, event: string, payload: Fields) {
      if (isOpen()) {
        write(
          topics.get(name)?.joinRef ?? null,
          nextReference(),
          name,
          event,
          payload
        );
      }
    },
  };
};

export type PhoenixSocket = ReturnType<typeof phoenixSocket>;
