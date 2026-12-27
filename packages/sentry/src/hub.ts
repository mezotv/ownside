import { observeVitals } from "@ownside/core/vitals";

import type { Client } from "./client.js";
import type { Pattern } from "./detail.js";
import type { ReplayEngine } from "./replay-engine.js";
import { Scope } from "./scope.js";
import { observe } from "./settle.js";
import { Topics } from "./topics.js";
import { Tracer } from "./tracer.js";

/**
 * Everything one installation shares: scopes, spans and browser patches. Disposing it
 * puts the page back as it was.
 */
export class Hub {
  measureVitals = observeVitals;
  readonly globalScope = new Scope();
  readonly isolationScope = new Scope();
  readonly tracer = new Tracer(this);
  readonly topics = new Topics();
  /** Every client that was started here. Only the last one is current. */
  readonly clients = new Set<Client>();
  /** The page is recorded once, also when several clients ask for it. */
  replay: ReplayEngine | undefined;
  /** Console calls that start with or match one of these stay silent. */
  readonly consoleFilters = new Set<Pattern>();
  /** Above zero while the page's own callback has already reported an error. */
  ignoreErrors = 0;
  readonly #stack = [new Scope()];
  readonly #controller = new AbortController();
  readonly #cleanups: (() => void)[] = [];

  get scope(): Scope {
    const top = this.#stack.at(-1);
    // SAFETY: The first scope is never removed.
    return top as Scope;
  }
  get client(): Client | undefined {
    return this.scope.getClient();
  }
  /** Aborted when the hub is disposed. Every listener uses it. */
  get signal() {
    return this.#controller.signal;
  }

  withScope<Result>(run: (scope: Scope) => Result): Result {
    return this.#enter(this.scope.clone(), run);
  }
  /** Use a given scope itself instead of a copy of the current one. */
  withScopeOf<Result>(scope: Scope, run: (scope: Scope) => Result): Result {
    return this.#enter(scope, run);
  }
  #enter<Result>(scope: Scope, run: (scope: Scope) => Result): Result {
    this.#stack.push(scope);
    return observe(
      () => run(scope),
      () => {
        if (this.#stack.length > 1) {
          this.#stack.pop();
        }
      }
    );
  }

  onDispose(cleanup: () => void) {
    this.#cleanups.push(cleanup);
  }
  dispose() {
    this.#controller.abort();
    // The page can keep a wrapper that it saved, which must not work any more.
    this.topics.clear();
    for (const cleanup of this.#cleanups.splice(0).toReversed()) {
      cleanup();
    }
  }
}
