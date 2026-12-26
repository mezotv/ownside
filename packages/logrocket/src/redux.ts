import { inspect } from "./items.js";
import type { Item } from "./items.js";
import type { Sink } from "./sink.js";

/** Structural types, so that the package does not depend on Redux. */
export interface ReduxOptions<State = unknown, Action = unknown> {
  /** Change an action before it is recorded. Null leaves it out. */
  actionSanitizer?: (action: Action) => Action | null;
  /** Change the state before it is recorded. Null leaves out the action. */
  stateSanitizer?: (state: State) => State | null;
}
export interface ReduxStore<State, Action> {
  dispatch: (action: Action) => Action;
  getState: () => State;
}
export type Next<Action, Result> = (action: Action) => Result;

/** Record the state and the actions of Redux stores. */
export const createRedux = (add: Sink["add"]) => {
  // Enhancers and middleware count their stores separately.
  let enhanced = 0;
  let connected = 0;
  const follow = <State, Action>(
    getState: () => State,
    storeId: number,
    { actionSanitizer, stateSanitizer }: ReduxOptions<State, Action>
  ) => {
    const readState = (): Item => {
      const state = getState();
      return inspect(stateSanitizer ? stateSanitizer(state) : state);
    };
    add("redux.InitialState", () => {
      try {
        return { state: readState(), storeId };
      } catch (error) {
        console.error(String(error));
        return { state: undefined, storeId };
      }
    });
    const describe = (action: Action, duration: number) => {
      try {
        const stateDelta = readState();
        const recorded = inspect(
          actionSanitizer ? actionSanitizer(action) : action
        );
        return stateDelta && recorded
          ? { action: recorded, duration, stateDelta, storeId }
          : null;
      } catch (error) {
        console.error(String(error));
        return null;
      }
    };
    return <Result>(action: Action, run: Next<Action, Result>) => {
      const start = performance.now();
      try {
        return run(action);
      } finally {
        const duration = performance.now() - start;
        add("redux.ReduxAction", () => describe(action, duration));
      }
    };
  };
  return {
    enhancer<State, Action>(options: ReduxOptions<State, Action> = {}) {
      return <Args extends unknown[], Store extends ReduxStore<State, Action>>(
        createStore: (...args: Args) => Store
      ) =>
        (...args: Args): Store => {
          const store = createStore(...args);
          const { dispatch } = store;
          const storeId = enhanced;
          enhanced += 1;
          const record = follow(store.getState, storeId, options);
          return { ...store, dispatch: (action) => record(action, dispatch) };
        };
    },
    middleware<State, Action>(options: ReduxOptions<State, Action> = {}) {
      return (store: { getState: () => State }) => {
        const storeId = connected;
        connected += 1;
        const record = follow(store.getState, storeId, options);
        return <Result>(next: Next<Action, Result>) =>
          (action: Action) =>
            record(action, next);
      };
    },
  };
};
