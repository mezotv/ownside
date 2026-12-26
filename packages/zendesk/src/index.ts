import { exposeGlobal, installOnce } from "@ownside/core/client";
import { installations as createRegistry } from "@ownside/core/lifecycle";
import { fieldsOf, isText, numberOf, textOf } from "@ownside/core/values";
import type { Value } from "@ownside/core/values";

import { createEngine } from "./client.js";
import type { ZendeskResult } from "./commands.js";
import type { ZendeskOptions } from "./options.js";
import type { ZendeskArgument, ZendeskCommand } from "./page-calls.js";
import { version } from "./wire.js";

export { zendeskMessenger } from "./client.js";
export { ZendeskError } from "./errors.js";
export type { ZendeskMessage } from "./client.js";
export type { ZendeskResult } from "./commands.js";
export type { EventName, ZendeskEvent, ZendeskListener } from "./events.js";
export { zendeskLabels } from "./labels.js";
export type { ZendeskLabels } from "./labels.js";
export { LoginFailedError } from "./login.js";
export type {
  ActiveCall,
  ZendeskCall,
  ZendeskCallHandlers,
  ZendeskOptions,
  ZendeskStorage,
} from "./options.js";
export type {
  ZendeskArgument,
  ZendeskCallback,
  ZendeskCommand,
  ZendeskExtensionApi,
  ZendeskRequest,
} from "./page-calls.js";
export { RenderFailedError } from "./placement.js";

export interface ZendeskApi {
  (...command: ZendeskCommand): ZendeskResult;
  widget?: string;
  version?: string;
}
type Stub = ZendeskApi & {
  /** Commands that Zendesk's snippet collects. */
  _?: Iterable<ZendeskArgument>[];
  t?: number;
};
type Globals = Window & {
  zE?: Stub;
  zEmbed?: Stub;
  zEMessenger?: Value;
};
export type InstallZendeskOptions = Partial<ZendeskOptions>;

/** Read the key from the snippet of the page. */
const keyInPage = () => {
  const address = document.querySelector("#ze-snippet")?.getAttribute("src");
  return address && URL.canParse(address, location.href)
    ? new URL(address, location.href).searchParams.get("key")
    : undefined;
};

const createInstallation = (host: Globals, given: InstallZendeskOptions) => {
  const settings = fieldsOf(host.zEMessenger);
  const stub = host.zE;
  const queue = (stub?._ ?? []).flatMap((entry): ZendeskCommand[] => {
    const [first, ...rest] = [...entry];
    // SAFETY: Page code starts a command with a name or a function, and the engine checks which one.
    return first ? [[first as ZendeskCommand[0], ...rest]] : [];
  });
  const engine = createEngine(
    { ...given, key: given.key ?? keyInPage() ?? "" },
    {
      namespace: isText(settings.storageNamespace)
        ? textOf(settings.storageNamespace)
        : undefined,
      queue,
      startedAt: numberOf(stub?.t),
      waitsForPlace: settings.autorender === false,
    }
  );
  const api: ZendeskApi = (...command) => engine.api(...command);
  api.widget = "messenger";
  api.version = version;
  const restore = [
    exposeGlobal(host, "zE", api),
    exposeGlobal(host, "zEmbed", api),
  ];
  return {
    command: api,
    consent: engine.consent,
    dispose() {
      engine.dispose();
      for (const undo of restore) {
        undo();
      }
    },
    flush: engine.flush,
  };
};
export type ZendeskInstallation = ReturnType<typeof createInstallation>;
const installations = createRegistry<Globals, ZendeskInstallation>();

/** Replace Zendesk's messenger script. The snippet of the page supplies the key. */
export const installZendesk = (options: InstallZendeskOptions = {}) => {
  const host: Globals = window;
  return installOnce(installations, host, () =>
    createInstallation(host, options)
  );
};
