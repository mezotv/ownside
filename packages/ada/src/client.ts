import { observeHistory } from "@ownside/core/navigation";
import type { Fields } from "@ownside/core/values";
import { createScope } from "@ownside/widget/scope";

import { readAccount } from "./account.js";
import { appearanceOf, checkBranding, startupConfig } from "./branding.js";
import {
  chooseHandle,
  endpointsOf,
  isRolledOut,
  loadAccount,
} from "./endpoints.js";
import { createEngine } from "./engine.js";
import type { Engine } from "./engine.js";
import type { Events, Publish } from "./events.js";
import { createLabels } from "./labels.js";
import type { AdaOptions, StartSettings } from "./options.js";
import { createView } from "./view.js";
import { readPublic } from "./wire.js";
import { createZendeskBridge } from "./zendesk-bridge.js";

export interface Client {
  dispose: () => void;
  engine: Engine;
  setTheme: (theme: NonNullable<StartSettings["theme"]>) => void;
  setBanner: (label: string | null) => void;
  setText: (text: string) => void;
}

/** Percentages are allowed, because older versions of the tag used them. */
const overrideOf = (value: number | undefined) =>
  value !== undefined && value > 1 ? value / 100 : value;

const warnAboutApp = ({ appUrl }: AdaOptions, publish: Publish) => {
  if (!appUrl) {
    return;
  }
  const reason = "This package only shows its own chat window.";
  console.warn(`[Ada] appUrl is not supported. ${reason}`);
  publish("ada.customApp.fallback", {
    appUrl,
    code: "unsupported",
    reason,
    retryable: false,
  });
};

/** Read the settings of the account and put the chat on the page. */
export const startClient = async (
  given: AdaOptions,
  events: Pick<Events, "hears" | "publish">,
  signal: AbortSignal
): Promise<Client | undefined> => {
  // The page can end the chat in each event and callback, and hears nothing after that.
  const publish: Publish = (key, data) => {
    if (!signal.aborted) {
      events.publish(key, data);
    }
  };
  const rollout = overrideOf(given.rolloutOverride);
  let { handle } = given;
  let body: Fields | undefined = given.account;
  if (!body) {
    const loaded = await loadAccount(given, handle, signal);
    ({ body } = loaded);
    if (signal.aborted) {
      return;
    }
    const chosen =
      loaded.handle === handle
        ? chooseHandle(handle, body, rollout)
        : loaded.handle;
    if (chosen !== handle) {
      handle = chosen;
      ({ body } = await loadAccount(given, handle, signal));
    }
  }
  if (signal.aborted) {
    return;
  }
  const options = {
    ...given,
    branding: checkBranding(given.branding),
    handle,
  };
  const account = { ...readAccount(body), handle };
  if (!account.chatEnabled && !options.headless) {
    console.warn(
      "[Ada] Sorry, please turn on the web chat integration in your bot's settings."
    );
    return;
  }
  const rolledOut = isRolledOut(handle, rollout ?? account.rollout);
  const labels = createLabels({
    load: (url) => readPublic(url, signal),
    offered: [account.language, ...account.languages],
    overrides: account.copy,
    translations: options.translations,
  });
  await labels.use(options.language ?? account.language);
  if (signal.aborted) {
    return;
  }
  const { zendeskChat } = options;
  const announceReady = () => {
    publish("ada:ready", { mode: options.headless ? "headless" : "visible" });
    const appearance = appearanceOf(account, options, labels.language);
    publish("core.startup.config", startupConfig(body, account, appearance));
  };
  const announceStart = () => {
    publish("ada:start", { isRolledOut: rolledOut });
  };
  const tellReady = () => {
    if (!signal.aborted) {
      options.adaReadyCallback?.({ isRolledOut: rolledOut });
    }
  };
  const engine = createEngine({
    account,
    endpoints: endpointsOf(options, handle),
    hears: events.hears,
    labels,
    options,
    publish,
    restarted() {
      announceStart();
      if (rolledOut) {
        announceReady();
      }
      tellReady();
    },
    rolledOut,
    zendesk:
      zendeskChat &&
      ((context, onTranscript) =>
        createZendeskBridge(context, zendeskChat, onTranscript)),
  });
  const scope = createScope();
  signal.addEventListener("abort", scope.dispose);
  scope.add(() => signal.removeEventListener("abort", scope.dispose));
  scope.add(engine.dispose);
  announceStart();
  tellReady();
  if (signal.aborted) {
    return;
  }
  const isShown = rolledOut && !options.headless;
  const view = isShown ? createView(engine) : undefined;
  if (view) {
    scope.add(view.dispose);
  }
  const moved = () => engine.setUrl(location.href);
  scope.add(observeHistory(history, moved));
  scope.listen(window, "popstate", moved);
  if (rolledOut) {
    announceReady();
    warnAboutApp(options, publish);
    if (signal.aborted) {
      return;
    }
    engine.start();
  }
  return {
    dispose: scope.dispose,
    engine,
    setBanner: (label) => view?.setBanner(label),
    setText: (text) => view?.setText(text),
    setTheme: (theme) => view?.setTheme(theme),
  };
};
