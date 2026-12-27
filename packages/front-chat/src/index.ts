import { exposeGlobal, installOnce } from "@ownside/core/client";
import { installations as createRegistry } from "@ownside/core/lifecycle";

import { createEngine } from "./client.js";
import type { FrontChatResult } from "./commands.js";
import type { Argument, FrontChatOptions, PageGlobals } from "./options.js";

export { createFrontChat } from "./client.js";
export type { FrontChatResult } from "./commands.js";
export type { FrontChatListener } from "./events.js";
export { frontChatLabels } from "./labels.js";
export type { FrontChatLabels, FrontChatLocale } from "./labels.js";
export type {
  Argument as FrontChatArgument,
  FrontChatContact,
  FrontChatIdentity,
  FrontChatInit,
  FrontChatOptions,
  Inset as FrontChatInset,
} from "./options.js";

export type FrontChatApi = (name: string, params?: Argument) => FrontChatResult;
type Globals = Window &
  PageGlobals & {
    /** Commands that Front's loader collects. */
    __frontCmdQueue?: (readonly [string, Argument?])[];
    FrontChat?: FrontChatApi;
  };
/** With a `chatId`, the widget starts without an `init` command. */
export type InstallFrontChatOptions = Partial<FrontChatOptions>;

const createInstallation = (
  host: Globals,
  { chatId, consent, labels, storage, ...init }: InstallFrontChatOptions
) => {
  const engine = createEngine(
    {
      ...(consent !== undefined && { consent }),
      ...(labels && { labels }),
      ...(storage !== undefined && { storage }),
    },
    () => host
  );
  const api: FrontChatApi = (name, params) => engine.command(name, params);
  if (chatId) {
    api("init", { ...init, chatId });
  }
  const queue = Array.isArray(host.__frontCmdQueue) ? host.__frontCmdQueue : [];
  for (const [name, params] of queue.splice(0)) {
    api(name, params);
  }
  const restore = exposeGlobal(host, "FrontChat", api);
  return {
    command: api,
    consent: engine.consent,
    dispose() {
      engine.dispose();
      restore();
    },
    flush: engine.flush,
  };
};
export type FrontChatInstallation = ReturnType<typeof createInstallation>;
const installations = createRegistry<Globals, FrontChatInstallation>();

/** Replace Front's chat script. Queued commands run in their order. */
export const installFrontChat = (options: InstallFrontChatOptions = {}) => {
  const host: Globals = window;
  return installOnce(installations, host, () =>
    createInstallation(host, options)
  );
};
