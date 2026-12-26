import { later } from "@ownside/core/client";
import { listOf, numberOf, parseValue } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import type { Engine } from "./engine.js";
import {
  buildEvents,
  buildIdentity,
  buildUserProperties,
  enrichEvents,
  enrichMetadata,
  sanitize,
} from "./enrich.js";
import { newId } from "./limits.js";
import type { Message } from "./messages.js";
import { linkReplays } from "./replay-links.js";
import type { CustomStep } from "./transformers.js";

type PipelineName = "addUserProperties" | "general" | "identity" | "metadata";
interface Step {
  relay?: CustomStep["relay"];
  run: (messages: Message[]) => Message[];
  /** Used instead of `run` while the page stays open. */
  wait?: (messages: Message[]) => Promise<Message[]>;
}
const longestWait = 5000;
const copy = (messages: Message[]): Message[] => {
  const copies = listOf(parseValue(JSON.stringify(messages)));
  // SAFETY: A JSON copy of messages has the shape of messages.
  return copies as Message[] & Value[];
};

/** Takes messages through Heap's steps and the functions of the page. */
export class Pipeline {
  readonly #engine: Engine;
  #delayed: Message[] = [];
  #waitingIdentities: { id: string | undefined; identity: string }[] = [];
  #waitingProperties: Fields[] = [];
  #isAnnounced = false;
  constructor(engine: Engine) {
    this.#engine = engine;
  }
  /** Whether Heap knows the first user, session and page view. */
  get isAnnounced() {
    return this.#isAnnounced;
  }
  /** Send new users, sessions and page views, after the blocking adapters. */
  announce(messages: Message[]) {
    this.releaseMetadata();
    if (this.#engine.adapters.isBlocking) {
      this.#delayed.push(...messages);
      later(this.#engine.signal, longestWait, () => this.releaseMetadata());
    } else {
      this.#send("metadata", messages);
    }
  }
  releaseMetadata() {
    const messages = this.#delayed;
    if (messages.length > 0) {
      this.#delayed = [];
      this.#send("metadata", messages);
    }
  }
  sendEvents(messages: Message[]) {
    if (messages.length > 0) {
      this.#send("general", messages);
    }
  }
  identify(identity: string, id?: string) {
    this.#send("identity", [
      {
        data: {},
        id: newId(),
        info: { identity, time: Date.now(), user_id: id },
        type: "core_identify_v3",
      },
    ]);
  }
  identifyWhenAnnounced(identity: string) {
    if (this.#isAnnounced) {
      this.identify(identity);
    } else {
      this.#waitingIdentities.push({ id: undefined, identity });
    }
  }
  addUserProperties(properties: Fields) {
    this.#send("addUserProperties", [
      {
        data: {},
        id: newId(),
        info: { properties, time: Date.now() },
        type: "core_aup",
      },
    ]);
  }
  addUserPropertiesWhenAnnounced(properties: Fields) {
    if (this.#isAnnounced) {
      this.addUserProperties(properties);
    } else {
      this.#waitingProperties.push(properties);
    }
  }

  #steps(name: PipelineName): Step[] {
    const engine = this.#engine;
    const step = (
      run: (target: Engine, messages: Message[]) => Message[]
    ): Step => ({ run: (messages) => run(engine, messages) });
    const own: Record<PipelineName, Step[]> = {
      addUserProperties: [step(sanitize), step(buildUserProperties)],
      general: [
        step(enrichEvents),
        step(linkReplays),
        step(sanitize),
        step(buildEvents),
      ],
      identity: [step(buildIdentity)],
      metadata: [
        step(enrichMetadata),
        {
          run: (messages) => {
            void engine.contentsquare.handshake(messages);
            return messages;
          },
          wait: (messages) => engine.contentsquare.handshake(messages),
        },
        step(linkReplays),
      ],
    };
    const custom = engine.transformers
      .of(name)
      .map((item) => this.#customStep(item));
    return [...own[name], ...custom];
  }
  #customStep({ isAsync, name, relay, run }: CustomStep): Step {
    const failed = (messages: Message[], error: Error) => {
      const detail = { reason: error.message };
      this.#engine.logger.warn(`Heap: transformer ${name} failed`, detail);
      return messages;
    };
    const wait = async (messages: Message[]) => {
      try {
        return await run(copy(messages));
      } catch (error) {
        return failed(messages, new Error(String(error)));
      }
    };
    const runNow = (messages: Message[]) => {
      try {
        const result = isAsync ? messages : run(copy(messages));
        return Array.isArray(result) ? result : [];
      } catch (error) {
        return failed(messages, new Error(String(error)));
      }
    };
    return { relay, run: runNow, ...(isAsync && { wait }) };
  }
  #send(name: PipelineName, messages: Message[]) {
    if (!this.#engine.isStopped) {
      this.#run(name, this.#steps(name), messages);
    }
  }
  #run(name: PipelineName, steps: readonly Step[], messages: Message[]) {
    let current = messages;
    for (const [index, { relay, run, wait }] of steps.entries()) {
      if (relay) {
        relay(current, name);
        return;
      }
      if (wait && !this.#engine.isLeaving) {
        void this.#runLater(
          name,
          steps.slice(index + 1),
          wait(current),
          current
        );
        return;
      }
      current = run(current);
    }
    if (current.length > 0 && !this.#engine.isStopped) {
      this.#finish(name, current);
    }
  }
  async #runLater(
    name: PipelineName,
    rest: readonly Step[],
    work: Promise<Message[]>,
    messages: Message[]
  ) {
    const { promise, resolve } = Promise.withResolvers<Message[]>();
    const cancel = later(this.#engine.signal, longestWait, () =>
      resolve(messages)
    );
    const result = await Promise.race([work, promise]);
    cancel();
    if (this.#engine.signal.aborted) {
      return;
    }
    this.#run(name, rest, Array.isArray(result) ? result : []);
  }
  #finish(name: PipelineName, messages: Message[]) {
    const { network, queue, visitor } = this.#engine;
    queue.remove(messages);
    network.add(messages);
    if (name === "metadata") {
      this.#afterMetadata();
      return;
    }
    const latest = Math.max(
      ...messages.map(({ data }) => numberOf(data.time) ?? 0)
    );
    if (latest > 0) {
      visitor.touch(latest);
    }
    if (name === "identity") {
      visitor.update({ identity: messages[0]?.data.identity });
    }
  }
  #afterMetadata() {
    this.#isAnnounced = true;
    this.#engine.announced();
    for (const { id, identity } of this.#waitingIdentities.splice(0)) {
      this.identify(identity, id);
    }
    for (const properties of this.#waitingProperties.splice(0)) {
      this.addUserProperties(properties);
    }
  }
}
