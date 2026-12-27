import { quietly } from "@ownside/core/async";
import { exposeGlobal, installOnce } from "@ownside/core/client";
import { installations as createRegistry } from "@ownside/core/lifecycle";

import { createEmbed } from "./embed.js";
import type { AdaEmbed } from "./embed.js";
import type { AdaOptions, StartSettings } from "./options.js";
import { drainQueue } from "./page-queue.js";
import type { QueuedAction } from "./page-queue.js";

export { AdaEmbedError } from "./errors.js";
export type { AdaEmbedErrorCode } from "./errors.js";
export { HeadlessModeError } from "./headless-error.js";
export type { AdaEmbed, Delegate, PlaybookOptions } from "./embed.js";
export type { ResetOptions } from "./engine.js";
export type { AllCallback, EventCallback } from "./events.js";
export type {
  AdaOptions,
  Branding,
  LocalizedText,
  MetaFields,
  MetaValue,
  PageSettings,
  Persistence,
  StartSettings,
  ThemeMode,
} from "./options.js";
export type { ZendeskChat, ZendeskChatEvent } from "./zendesk-chat.js";
export type { QueuedAction } from "./page-queue.js";

interface MessagingSdk {
  createAdaEmbedInterface: (settings?: StartSettings) => AdaEmbed;
}
type Globals = Window & {
  __AdaEmbedLoaderInitialActionQueue?: QueuedAction[] | undefined;
  __AdaMessagingSdkBootstrap?: Promise<MessagingSdk> | undefined;
  adaEmbed?: AdaEmbed | undefined;
};

/** Start the chat of an account, and control it with the same calls as `window.adaEmbed`. */
export const createAda = (options: AdaOptions) => {
  const { account, consent, translations, verify, zendeskChat, ...settings } =
    options;
  const { embed, ...handle } = createEmbed(settings, {
    account,
    consent,
    translations,
    verify,
    zendeskChat,
  });
  const ready = embed.start();
  quietly(ready);
  const { consent: choose, dispose, flush } = handle;
  return { consent: choose, dispose, embed, flush, ready };
};
export type AdaChat = ReturnType<typeof createAda>;

export type InstallAdaOptions = Partial<AdaOptions>;

const install = (host: Globals, options: InstallAdaOptions) => {
  const { account, consent, translations, verify, zendeskChat, ...settings } =
    options;
  const { embed, ...handle } = createEmbed(settings, {
    account,
    consent,
    translations,
    verify,
    zendeskChat,
  });
  let isDisposed = false;
  const queue = host.__AdaEmbedLoaderInitialActionQueue ?? [];
  const extra: ReturnType<typeof createEmbed>[] = [];
  const restore = [
    exposeGlobal(host, "adaEmbed", embed),
    exposeGlobal(
      host,
      "__AdaMessagingSdkBootstrap",
      Promise.resolve({
        createAdaEmbedInterface(given) {
          const created = createEmbed(
            { ...settings, ...given },
            {
              account,
              consent: handle.isGranted(),
              translations,
              verify,
              zendeskChat,
            }
          );
          if (isDisposed) {
            created.dispose();
          } else {
            extra.push(created);
          }
          return created.embed;
        },
      })
    ),
  ];
  Reflect.deleteProperty(host, "__AdaEmbedLoaderInitialActionQueue");
  drainQueue(embed, queue);
  const { lazy, handle: name } = { ...host.adaSettings, ...settings };
  if (name && !lazy && queue.every(({ method }) => method !== "start")) {
    quietly(embed.start());
  }
  return {
    consent(granted: boolean) {
      handle.consent(granted);
      for (const item of extra) {
        item.consent(granted);
      }
    },
    dispose() {
      isDisposed = true;
      handle.dispose();
      for (const item of extra) {
        item.dispose();
      }
      for (const undo of restore) {
        undo();
      }
    },
    embed,
    async flush() {
      await Promise.all([handle, ...extra].map((item) => item.flush()));
    },
  };
};
export type AdaInstallation = ReturnType<typeof install>;

const installed = createRegistry<Window, AdaInstallation>();

/** Offer the chat as `window.adaEmbed`, and start it when the page names an account. */
export const installAda = (options: InstallAdaOptions = {}) =>
  installOnce(installed, window, () => install(window, options));
