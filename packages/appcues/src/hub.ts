import type { Fields } from "@ownside/core/values";

import { topic } from "./bus.js";
import type { ActivityEvent, PageEvent } from "./events.js";
import { toActivity } from "./events.js";
import type { References } from "./flow.js";
import type { Site } from "./settings.js";

export interface ActivityItem {
  events?: ActivityEvent[];
  groupId?: string | null;
  groupProperties?: Fields;
  /** Send it at once, apart from other activity. */
  isUrgent?: boolean;
  properties?: Fields;
  /** Ask the API which content to show. */
  trigger?: boolean;
}
export interface Session {
  duration: number;
  id: string;
  lastEventTimestamp?: number;
  timestamp: number;
}
/** Content that a flow, a link or a checklist asks for. */
export interface ShowRequest {
  id: string;
  references?: References | undefined;
}
export interface SentRequest {
  requestId: string;
  url: string | undefined;
  userId: string;
}
export type Listener = (...values: never[]) => Promise<void> | void;
/** What `this` is inside a listener. */
export type ListenerContext = WeakKey;
export interface Subscription {
  context: ListenerContext | undefined;
  listener: Listener;
}

export interface State {
  /** The page whose stored content was looked up last. */
  checked?: PageCheckState | undefined;
  identified: boolean;
  session?: Session;
  snippetContext: Fields;
  /** The first look at the stored content is over. */
  started: boolean;
  user: Fields;
}
interface PageCheckState {
  complete: boolean;
  url: string;
}
type Values = (ActivityEvent | PageEvent | string | undefined)[];
const notify = async (
  signal: AbortSignal,
  subscriptions: Subscription[],
  values: Values
) => {
  for (const { context, listener } of subscriptions) {
    // An earlier listener can withdraw consent.
    if (signal.aborted) {
      return;
    }
    // SAFETY: Page listeners take the event, and `all` listeners also its ID.
    const known = values as never[];
    try {
      const answer = listener.call(context ?? window, ...known);
      if (answer instanceof Promise) {
        // oxlint-disable-next-line no-await-in-loop -- Listeners run one after the other.
        await answer;
      }
    } catch {
      // An error in a page listener must not stop the content.
    }
  }
};

/** The state and the notices that the parts of the client share. */
export const createHub = (signal: AbortSignal, site: Site) => {
  const subscriptions = new Map<string, Subscription[]>();
  const pending = new Map<string, Set<Promise<boolean>>>();
  const state: State = {
    identified: false,
    snippetContext: {},
    started: false,
    user: {},
  };
  const notices = {
    activity: topic<ActivityItem>(),
    answer: topic<Fields>(),
    checked: topic(),
    cleared: topic(),
    /** Whether a flow needs the room of checklists and launchpads. */
    crowded: topic<boolean>(),
    event: topic<{ event: PageEvent; scope: string }>(),
    finished: topic<{ event: PageEvent; scope: string }>(),
    identified: topic(),
    identifying: topic<string>(),
    request: topic<SentRequest>(),
    revealed: topic<{ metrics: Fields }>(),
    sent: topic(),
    session: topic(),
    show: topic<ShowRequest>(),
    timeout: topic<string>(),
  };
  /** Tell the page about an event. It is not sent to Appcues. */
  const announce = async (scope: string, event: PageEvent) => {
    if (signal.aborted) {
      return;
    }
    const { promise, resolve } = Promise.withResolvers<boolean>();
    const open = pending.get(scope) ?? new Set();
    pending.set(scope, open.add(promise));
    notices.event.emit({ event, scope });
    await Promise.all([
      notify(signal, subscriptions.get(event.id) ?? [], [event]),
      notify(signal, subscriptions.get("all") ?? [], [event.id, event]),
    ]);
    open.delete(promise);
    resolve(true);
    notices.finished.emit({ event, scope });
  };
  const send = (item: ActivityItem) => {
    if (!signal.aborted) {
      notices.activity.emit(item);
    }
  };
  return {
    addListener(name: string, listener: Listener, context?: ListenerContext) {
      const list = subscriptions.get(name) ?? [];
      const known = list.some(
        (entry) => entry.listener === listener && entry.context === context
      );
      if (!known) {
        subscriptions.set(name, [...list, { context, listener }]);
      }
    },
    announce,
    /** Buttons of content can send an event of the account. It has no ID. */
    announceButton(event: ActivityEvent) {
      void notify(signal, subscriptions.get("all") ?? [], [undefined, event]);
    },
    /** Wait until the listeners have handled the events of one content item. */
    async announced(scope: string) {
      await Promise.all(pending.get(scope) ?? []);
    },
    mergeUser(properties: Fields) {
      const { userId } = state.user;
      state.user = {
        ...state.user,
        ...properties,
        ...(userId ? { userId } : null),
      };
    },
    notices,
    /** Without a listener, remove all listeners of the name. */
    removeListener(
      name: string,
      listener?: Listener,
      context?: ListenerContext
    ) {
      const list = subscriptions.get(name) ?? [];
      const index = list.findIndex(
        (entry) => entry.listener === listener && entry.context === context
      );
      subscriptions.set(
        name,
        listener ? list.filter((_, position) => position !== index) : []
      );
    },
    /** Tell the page and Appcues about events. */
    report(scope: string, ...events: PageEvent[]) {
      for (const event of events) {
        void announce(scope, event);
      }
      send({ events: events.map(toActivity) });
    },
    send,
    sessionId: () => state.session?.id,
    signal,
    site,
    state,
    userId() {
      const { userId } = state.user;
      return userId === undefined || userId === null
        ? undefined
        : String(userId);
    },
  };
};
export type Hub = ReturnType<typeof createHub>;
