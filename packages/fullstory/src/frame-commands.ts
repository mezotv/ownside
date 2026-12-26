import type { Value } from "@ownside/core/values";

import type { Call, EventEntry } from "./api-types.js";
import { CommandBatch, dataOf } from "./commands.js";
import { describeEnvironment } from "./environment.js";
import type { Environment } from "./environment.js";
import type { InitConfig } from "./init-config.js";
import type { Messages } from "./messages.js";
import { Observers } from "./observers.js";
import { describeSession } from "./session-link.js";
import type { Session } from "./session-link.js";
import { Variables } from "./variables.js";

export interface FrameCommandsOptions {
  environment: Environment;
  init: InitConfig | undefined;
  messages: Messages;
  nodeId: (node: Value) => number;
  record: (event: EventEntry) => void;
  session: () => Session | undefined;
}

/** Run the commands that work in a frame. The others belong to the page around it. */
export class FrameCommands {
  readonly observers = new Observers();
  readonly #options: FrameCommandsOptions;
  readonly #variables = new Variables();

  constructor(options: FrameCommandsOptions) {
    this.#options = options;
  }

  readonly run = (call: Call) => {
    const { environment, init, messages, nodeId, record, session } =
      this.#options;
    const batch = new CommandBatch({
      clean: (text) => messages.clean(text),
      config: () => ({ env: describeEnvironment(environment) }),
      inFrame: true,
      init,
      isStarted: true,
      log: (level, texts) => messages.describe(level, texts, "fs"),
      nodeId: (node) => nodeId(dataOf(node)),
      observe: (options) => this.observers.add(options),
      savedHash: undefined,
      session: (format) => describeSession(environment, session(), format),
      variables: this.#variables,
    });
    batch.run(call);
    const { accepted, events, observesStart, refused } = batch.outcome;
    for (const event of events) {
      record(event);
    }
    for (const answer of accepted) {
      answer.resolve();
    }
    for (const answer of refused) {
      answer.reject();
    }
    if (observesStart) {
      this.announceStart(true);
    }
  };

  announceStart(once = false) {
    const { environment, session } = this.#options;
    this.observers.notify(
      "start",
      {
        env: describeEnvironment(environment),
        sessionUrl: describeSession(environment, session(), "url") ?? "",
      },
      once
    );
  }
}
