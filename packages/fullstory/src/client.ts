import { consentGate } from "@ownside/core/client";

import { messages } from "./api-types.js";
import type { Argument, Call, Result } from "./api-types.js";
import { Conductor } from "./conductor.js";
import type { EnvironmentOptions } from "./environment.js";
import { forgetVisitor } from "./forget.js";
import { canJoin, FrameConductor } from "./frame-client.js";
import { readOrigins } from "./frame-origins.js";
import type { Runner } from "./runner.js";
import type { View } from "./view.js";

export interface FullStoryOptions extends EnvironmentOptions {
  /**
   * Defaults to true. Pass false until the visitor agrees to recording. This is not the consent
   * that Fullstory knows, which only reveals elements that need consent.
   */
  consent?: boolean;
}

const checkOrganization = (organization: string) => {
  if (!/^[\w-]{1,64}$/u.test(organization)) {
    throw new TypeError("Expected a Fullstory organization ID");
  }
};

type Options = Omit<FullStoryOptions, "consent">;

/** Other frames leave the visitor to the page around them. */
const ownsVisitor = ({ frame }: Options, view: View) =>
  view.parent === view || frame === "separate";

/** Record this window as a page, as a part of the page around it, or not at all. */
const createRunner = (
  options: Options,
  signal: AbortSignal,
  calls: Call[],
  view: View
): Runner => {
  if (ownsVisitor(options, view)) {
    return new Conductor(options, signal, calls, view);
  }
  return options.frame === "join" || canJoin(view, options.namespace)
    ? new FrameConductor(options, signal, calls, view)
    : new Conductor({ ...options, organization: "" }, signal, calls, view);
};

/** Keep commands until the visitor agrees, and run them only while they do. */
export const createClient = (options: Options) => {
  if (options.organization) {
    checkOrganization(options.organization);
  }
  readOrigins(options.parentOrigins);
  readOrigins(options.frameOrigins);
  const view: View = window;
  let conductor: Runner | undefined;
  let waiting: Call[] | undefined = [];
  const gate = consentGate((signal) => {
    const calls = waiting ?? [];
    waiting = undefined;
    conductor = createRunner(options, signal, calls, view);
    signal.addEventListener(
      "abort",
      () => {
        conductor = undefined;
      },
      { once: true }
    );
  });

  const run = (call: Call) => {
    const [_name, _argument, _source, _resolve, reject] = call;
    if (conductor) {
      conductor.run(call);
    } else if (waiting) {
      waiting.push(call);
    } else {
      reject?.(new Error(messages.shutdown));
    }
  };

  return {
    /** Resolve to the result of a command, once the recording runs. */
    async ask(name: string, argument?: Argument, version = 2) {
      const { promise, reject, resolve } = Promise.withResolvers<Result>();
      run([name, argument, undefined, resolve, reject, version]);
      return await promise;
    },
    /** Everything starts when this becomes true and stops when it becomes false. */
    consent(granted: boolean) {
      const isWithdrawal = gate.active && !granted;
      gate.consent(granted);
      if (isWithdrawal && ownsVisitor(options, view)) {
        forgetVisitor();
      }
    },
    /** The recording of this page, while there is one. */
    get current() {
      return conductor;
    },
    dispose() {
      const calls = waiting ?? [];
      waiting = undefined;
      gate.dispose();
      for (const call of calls) {
        run(call);
      }
    },
    /** Send what was recorded until now. */
    async flush() {
      await conductor?.page?.flush();
    },
    run,
  };
};
export type Client = ReturnType<typeof createClient>;
