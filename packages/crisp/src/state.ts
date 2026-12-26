import { copyValue, fieldsOf } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import { isEqual } from "./equal.js";
import type { Sync } from "./sync.js";
import { childField } from "./wire.js";
import type { Wire } from "./wire.js";

export type StateName =
  | "alert"
  | "conversation"
  | "expanded"
  | "intent"
  | "maximized"
  | "operator"
  | "textarea"
  | "trigger";
type Listener = (session: string, value: Value) => void;

const defaults = (): Fields => ({
  alert: {},
  conversation: "default",
  expanded: false,
  intent: {},
  maximized: true,
  operator: {},
  textarea: "",
  trigger: [],
});

/** Shared state of the chat, which follows the visitor between tabs. */
export const createState = (wire: Wire, sync: Sync) => {
  const sessions = new Map<
    string,
    {
      pending: Fields;
      saved: (() => void)[];
      values: Fields;
      cancel?: () => void;
    }
  >();
  const listeners = new Map<StateName, Listener>();
  const entry = (session: string) => {
    const known = sessions.get(session) ?? {
      pending: {},
      saved: [],
      values: defaults(),
    };
    sessions.set(session, known);
    return known;
  };

  const get = (name: StateName, session = wire.session.id) =>
    entry(session).values[name];
  const apply = (session: string, name: StateName, value: Value) => {
    entry(session).values[name] = value;
    listeners.get(name)?.(session, value);
  };
  const set = (
    name: StateName,
    value: Value,
    session = wire.session.id,
    {
      done,
      force = false,
      immediate = false,
    }: {
      done?: () => void;
      force?: boolean;
      immediate?: boolean;
    } = {}
  ) => {
    const current = entry(session);
    if (!force && isEqual(current.values[name], value)) {
      return;
    }
    current.pending[name] = value;
    current.cancel?.();
    apply(session, name, value);
    if (done) {
      current.saved.push(done);
    }
    current.cancel = wire.scope.timeout(
      () => {
        const data = copyValue(current.pending);
        const saved = current.saved.splice(0);
        current.pending = {};
        if (Object.keys(data).length) {
          sync("state", data, session);
          wire.socket.emit("session:state", {
            ...data,
            ...childField(wire, session),
          });
        }
        for (const finish of saved) {
          finish();
        }
      },
      immediate ? 0 : 250
    );
  };

  const merge = (
    name: "alert" | "intent",
    changes: Fields,
    session?: string
  ) => {
    const next = { ...fieldsOf(get(name, session)) };
    for (const [key, value] of Object.entries(changes)) {
      if (name === "alert" && next[key] === "lock" && value !== "unlock") {
        continue;
      }
      if (value === undefined) {
        Reflect.deleteProperty(next, key);
      } else {
        next[key] = value;
      }
    }
    set(name, next, session);
  };

  return {
    alert: (name: string, value: string, session?: string) =>
      merge("alert", { [name]: value }, session),
    get,
    /** An intent the visitor dismissed stays dismissed unless forced. */
    intent(name: string, value: Value, session?: string, force = false) {
      if (force || fieldsOf(get("intent", session))[name] !== false) {
        merge("intent", { [name]: value }, session);
      }
    },
    on: (name: StateName, listener: Listener) => {
      listeners.set(name, listener);
    },
    /** Take changes from another tab or from the stored session. */
    receive(data: Fields, session: string) {
      const current = entry(session);
      // SAFETY: Only the names of known states are kept.
      const names = Object.keys(defaults()) as StateName[];
      for (const name of names) {
        const value = data[name];
        if (value !== undefined && !isEqual(value, current.values[name])) {
          Reflect.deleteProperty(current.pending, name);
          apply(session, name, value);
        }
      }
    },
    restore(data: Fields, session: string) {
      const known = Object.entries(defaults()).map(([name, value]) => [
        name,
        data[name] ?? value,
      ]);
      entry(session).values = Object.fromEntries(known);
    },
    set,
  };
};

export type State = ReturnType<typeof createState>;
