import { copyValue, fieldsOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import { language } from "./environment.js";
import { applyOperations } from "./identify.js";

/** An event from another Amplitude library, such as Experiment. */
export interface BridgeEvent {
  eventProperties?: Fields;
  eventType: string;
}
interface Identity extends Fields {
  deviceId?: string | undefined;
  optOut?: boolean | undefined;
  userId?: string | undefined;
  userProperties?: Fields | undefined;
}
type IdentityListener = (identity: Identity) => void;
type Receiver = (event: BridgeEvent) => void;
const maximumEvents = 512;

const sortedText = (identity: Fields): string =>
  JSON.stringify(identity, (_key, value) =>
    value === Object(value) && !Array.isArray(value)
      ? Object.fromEntries(
          Object.entries(value).toSorted(([first], [second]) =>
            first < second ? -1 : 1
          )
        )
      : value
  );

const createIdentityStore = () => {
  let current: Identity = { userProperties: {} };
  const listeners = new Set<IdentityListener>();
  const setIdentity = (identity: Identity) => {
    const before = sortedText(current);
    current = { ...identity };
    if (sortedText(current) !== before) {
      for (const notify of listeners) {
        notify(identity);
      }
    }
  };
  const editIdentity = () => {
    const next: Identity = {
      ...copyValue(current),
      userProperties: { ...fieldsOf(current.userProperties) },
    };
    const editor = {
      commit() {
        setIdentity(next);
        return editor;
      },
      setDeviceId(deviceId: string | undefined) {
        next.deviceId = deviceId;
        return editor;
      },
      setOptOut(optOut: boolean) {
        next.optOut = optOut;
        return editor;
      },
      setUserId(userId: string | undefined) {
        next.userId = userId;
        return editor;
      },
      setUserProperties(properties: Fields) {
        next.userProperties = properties;
        return editor;
      },
      updateUserProperties(changes: Fields) {
        const operations = Object.entries(changes).filter(([key]) =>
          ["$clearAll", "$set", "$unset"].includes(key)
        );
        next.userProperties = applyOperations(
          fieldsOf(next.userProperties),
          Object.fromEntries(operations)
        );
        return editor;
      },
    };
    return editor;
  };
  return {
    addIdentityListener: (listener: IdentityListener) => {
      listeners.add(listener);
    },
    editIdentity,
    getIdentity: (): Identity => ({ ...current }),
    removeIdentityListener: (listener: IdentityListener) => {
      listeners.delete(listener);
    },
    setIdentity,
  };
};

const createEventBridge = () => {
  let receiver: Receiver | undefined;
  const queue: BridgeEvent[] = [];
  return {
    logEvent(event: BridgeEvent) {
      if (receiver) {
        receiver(event);
      } else if (queue.length < maximumEvents) {
        queue.push(event);
      }
    },
    setEventReceiver(replacement: Receiver | undefined) {
      receiver = replacement;
      const waiting = replacement ? queue.splice(0) : [];
      for (const event of waiting) {
        receiver?.(event);
      }
    },
  };
};

const createConnector = () => ({
  applicationContextProvider: {
    getApplicationContext: () => ({
      language: language(),
      platform: "Web",
    }),
  },
  eventBridge: createEventBridge(),
  identityStore: createIdentityStore(),
});
export type Connector = ReturnType<typeof createConnector>;
interface ConnectorHost extends Window {
  analyticsConnectorInstances?: Record<string, Connector>;
}

/** The signals of the clients that use a connector which this package created. */
const users = new WeakMap<Connector, Set<AbortSignal>>();

/** The meeting point of Amplitude's libraries on one page. They find it by this global name. */
export const connectorOf = (instance: string, user: AbortSignal): Connector => {
  const host: ConnectorHost = window;
  host.analyticsConnectorInstances ??= {};
  let connector = host.analyticsConnectorInstances[instance];
  if (!connector) {
    connector = createConnector();
    host.analyticsConnectorInstances[instance] = connector;
    users.set(connector, new Set());
  }
  users.get(connector)?.add(user);
  return connector;
};
export const removeConnector = (instance: string, connector: Connector) => {
  const host: ConnectorHost = window;
  const connectors = host.analyticsConnectorInstances;
  if (connectors?.[instance] === connector) {
    Reflect.deleteProperty(connectors, instance);
    if (Object.keys(connectors).length === 0) {
      Reflect.deleteProperty(host, "analyticsConnectorInstances");
    }
  }
};

/** Remove a connector with its last client. One that another library made stays. */
export const leaveConnector = (
  instance: string,
  connector: Connector,
  user: AbortSignal
) => {
  const others = users.get(connector);
  others?.delete(user);
  if (others?.size === 0) {
    removeConnector(instance, connector);
  }
};
