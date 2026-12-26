type Listener<Args extends unknown[]> = (...args: Args) => void;
interface Entry {
  run: (args: never) => void;
  token: WeakKey;
}

/**
 * Named events with typed arguments. Listeners run in registration order, and an
 * error in a listener reaches the caller of emit, as it does in Analytics.js.
 */
export class Emitter<Events extends Record<keyof Events, unknown[]>> {
  readonly #entries = new Map<keyof Events, Entry[]>();

  readonly on = <Name extends keyof Events>(
    name: Name,
    listener: Listener<Events[Name]>
  ) => {
    this.#add(name, listener, (args) => listener(...args));
    return this;
  };

  readonly once = <Name extends keyof Events>(
    name: Name,
    listener: Listener<Events[Name]>
  ) => {
    this.#add(name, listener, (args) => {
      this.off(name, listener);
      listener(...args);
    });
    return this;
  };

  readonly off = <Name extends keyof Events>(
    name: Name,
    listener: Listener<Events[Name]>
  ) => {
    const kept = this.#entries
      .get(name)
      ?.filter((entry) => entry.token !== listener);
    this.#entries.set(name, kept ?? []);
    return this;
  };

  readonly emit = <Name extends keyof Events>(
    name: Name,
    ...args: Events[Name]
  ) => {
    // Changes replace the list, so listeners can remove themselves meanwhile.
    for (const { run } of this.#entries.get(name) ?? []) {
      // SAFETY: Each entry was registered with a listener for this same name.
      run(args as never);
    }
    return this;
  };

  #add<Name extends keyof Events>(
    name: Name,
    token: Listener<Events[Name]>,
    run: (args: Events[Name]) => void
  ) {
    this.#entries.set(name, [
      ...(this.#entries.get(name) ?? []),
      { run, token },
    ]);
  }

  protected removeListeners() {
    this.#entries.clear();
  }
}
