import { every, later } from "@ownside/core/client";
import type { Fields } from "@ownside/core/values";
import { element } from "@ownside/widget/dom";

import type { App } from "./app.js";
import { button } from "./controls.js";
import { createDiscovery } from "./discovery.js";
import type { Trigger } from "./discovery.js";
import {
  answeredRecently,
  appearanceTime,
  offersInput,
  offersStarters,
  pauses,
} from "./offers.js";
import {
  beside,
  loadStarters,
  pickedMetadata,
  trackStarters,
} from "./starter-data.js";
import type { Starter } from "./starter-data.js";
import { createPageStyle } from "./starters.js";
import type { Starters, Ways } from "./starters.js";
import { keys } from "./storage.js";
import type { StoreData } from "./store-data.js";

const checkTime = 500;
const minute = 60_000;
/** How long suggestions may be away before they stay away on this page. */
const absence = 5000;

interface EngagementWays extends Ways {
  /** Open the chat for a question of the visitor's own. */
  onAskAnything: (metadata: Fields) => void;
}
interface Entry {
  /** Also names the entry in the page's CSS. */
  kind: "ask-anything" | "conversation-starters" | "discovery-trigger";
  hint?: string;
  run: () => void;
  text: string;
}

const isDue = ({ storage }: App, name: string) =>
  Date.now() >= (Date.parse(storage.get(name) ?? "") || 0);
const postpone = ({ storage }: App, name: string, time: number) =>
  storage.set(name, new Date(Date.now() + time).toISOString());

/** Offer the assistant's questions and its input in one list beside the launcher. */
export const createEngagement = (
  current: () => App,
  store: StoreData,
  signal: AbortSignal,
  { isBlocked, onAsk, onAskAnything }: EngagementWays
): Starters => {
  const discovery = createDiscovery(current, store);
  let address = "";
  let starters: Starter[] = [];
  let triggers: Trigger[] = [];
  let node: Element | undefined;
  let drawn = "";
  let ready = false;
  let waiting = false;
  let gone = false;
  /** Suggestions were on the page since the chat was open last. */
  let displayed = false;
  let cancelAbsence: (() => void) | undefined;

  const show = (next?: Element) => {
    node?.remove();
    const wasShown = node !== undefined;
    node = next;
    current().chat.setLauncherDismiss(next && "Dismiss suggestions");
    if (next) {
      displayed = true;
      cancelAbsence?.();
      cancelAbsence = undefined;
      current().chat.host.root.append(next);
    } else {
      drawn = "";
      if (wasShown) {
        cancelAbsence = later(signal, absence, () => {
          gone = true;
        });
      }
    }
  };
  const finish = () => {
    gone = true;
    show();
  };
  const pickStarter = async (starter: Starter) => {
    const app = current();
    const metadata = await pickedMetadata(app, store, starter);
    if (signal.aborted) {
      return;
    }
    onAsk(starter.text, metadata);
    postpone(app, keys.startersLater, minute);
    app.track("message-sent-by-shopper", {
      metadata: { conversationStarterLocation: beside },
    });
  };
  const pickTrigger = async (trigger: Trigger) => {
    discovery.clicked(trigger);
    try {
      const metadata = await discovery.metadata(trigger);
      if (signal.aborted) {
        return;
      }
      onAsk(trigger.text, metadata);
      postpone(current(), keys.startersLater, minute);
    } catch {
      if (!signal.aborted) {
        discovery.failed(trigger);
      }
    }
  };
  const isFree = () => {
    const app = current();
    return !gone && app.offered && !app.chat.isOpen && !isBlocked();
  };
  const mayAsk = () => {
    const app = current();
    return !answeredRecently(app) && isDue(app, keys.startersLater);
  };
  const entries = (): Entry[] => {
    const app = current();
    const { account, texts } = app;
    const asks = mayAsk();
    return [
      ...(asks ? triggers : []).map((trigger): Entry => ({
        kind: "discovery-trigger",
        run() {
          void pickTrigger(trigger);
        },
        text: trigger.text,
      })),
      ...(asks && offersStarters(app) ? starters : []).map(
        (starter): Entry => ({
          kind: "conversation-starters",
          run() {
            void pickStarter(starter);
          },
          text: starter.text,
        })
      ),
      ...(offersInput(app) && isDue(app, keys.askLater)
        ? [
            {
              hint: texts.app("chatWithUs"),
              kind: "ask-anything",
              run() {
                postpone(app, keys.askLater, pauses.used);
                onAskAnything({
                  askAnythingInputLocation: beside,
                  floatingChatInputId: account.agent.floatingInputId,
                });
              },
              text: texts.portal("imLookingFor"),
            } satisfies Entry,
          ]
        : []),
    ];
  };
  const draw = () => {
    const list = isFree() ? entries() : [];
    if (list.length > 0 && !ready) {
      if (!waiting) {
        waiting = true;
        later(signal, appearanceTime(current()), () => {
          ready = true;
          draw();
        });
      }
      return;
    }
    const state = JSON.stringify(list);
    if (list.length === 0) {
      if (node) {
        show();
      }
      return;
    }
    if (state === drawn) {
      return;
    }
    const isFirst = node === undefined;
    show(
      element(
        "section",
        {
          "aria-label": "Gorgias Shopper Engagement",
          class: "engagement enter gorgias-chat-floating-engagement-strip",
          role: "group",
        },
        ...list.map(({ hint, kind, run, text }) => {
          const entry = button(
            text,
            `entry gorgias-chat-floating-action-button ${kind}`,
            () => {
              finish();
              run();
            }
          );
          if (hint) {
            entry.title = hint;
          }
          return entry;
        })
      )
    );
    drawn = state;
    if (isFirst && list.some(({ kind }) => kind === "conversation-starters")) {
      trackStarters(
        current(),
        starters.map((starter) => ({ ...starter })),
        beside
      );
    }
    if (list.some(({ kind }) => kind === "discovery-trigger")) {
      discovery.shown(triggers);
    }
  };
  const load = async () => {
    const app = current();
    starters = [];
    if (app.account.startersUrl && offersStarters(app)) {
      try {
        starters = await loadStarters(app);
      } catch {
        starters = [];
      }
    }
  };
  let loadedTriggers = false;
  const check = () => {
    const app = current();
    if (displayed && app.chat.isOpen) {
      displayed = false;
      app.events.emit("conversation-starter:closed");
    }
    if (isFree() && mayAsk()) {
      if (address !== window.location.href) {
        address = window.location.href;
        void load();
      }
      if (!loadedTriggers) {
        loadedTriggers = true;
        void (async () => {
          triggers = await discovery.load();
        })();
      }
    }
    draw();
  };
  every(signal, checkTime, check);
  signal.addEventListener("abort", () => node?.remove(), { once: true });
  return {
    check,
    close() {
      if (!node) {
        return false;
      }
      const app = current();
      postpone(app, keys.startersLater, minute);
      postpone(app, keys.askLater, pauses.dismissed);
      finish();
      app.events.emit("conversation-starter:closed");
      return true;
    },
    enable() {
      current().settings.starters = true;
      address = "";
      check();
    },
    style: createPageStyle(current),
  };
};
