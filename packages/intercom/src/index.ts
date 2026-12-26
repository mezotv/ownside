import { exposeGlobal, installOnce } from "@ownside/core/client";
import { installations as createRegistry } from "@ownside/core/lifecycle";
import { fieldsOf, textOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import { createEngine } from "./client.js";
import { dataOf } from "./commands.js";
import type { IntercomApi, IntercomCommand } from "./commands.js";
import type { IntercomOptions } from "./options.js";

export { intercomMessenger } from "./client.js";
export type { Visitor } from "./client.js";
export type {
  IntercomApi,
  IntercomArgument,
  IntercomCommand,
  IntercomResult,
} from "./commands.js";
export type { IntercomHandler } from "./events.js";
export { intercomLabels } from "./labels.js";
export type { IntercomLabels } from "./labels.js";
export type {
  IntercomOptions,
  IntercomRegion,
  IntercomSettings,
} from "./options.js";

type Stub = IntercomApi & { q?: Iterable<IntercomCommand[number]>[] };
type Globals = Window & {
  Intercom?: Stub;
  intercomSettings?: Fields;
};
export type InstallIntercomOptions = Partial<IntercomOptions>;

const createInstallation = (host: Globals, given: InstallIntercomOptions) => {
  const settings = { ...fieldsOf(host.intercomSettings), ...given.settings };
  const queue = (host.Intercom?.q ?? []).flatMap((entry): IntercomCommand[] => {
    const [name, ...args] = [...entry];
    return name ? [[String(name), ...args]] : [];
  });
  const booted = queue.find(([name]) => name === "boot")?.[1];
  const engine = createEngine(
    {
      ...given,
      appId:
        given.appId ??
        textOf(settings.app_id) ??
        textOf(fieldsOf(dataOf(booted)).app_id) ??
        "",
      settings,
    },
    { queue }
  );
  const api: IntercomApi = (name, ...args) => engine.api(name, ...args);
  api.booted = true;
  const restore = exposeGlobal(host, "Intercom", api);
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

export type IntercomInstallation = ReturnType<typeof createInstallation>;
const installations = createRegistry<Globals, IntercomInstallation>();

/** Replace Intercom's script. Options win over `window.intercomSettings`. */
export const installIntercom = (options: InstallIntercomOptions = {}) => {
  const host: Globals = window;
  return installOnce(installations, host, () =>
    createInstallation(host, options)
  );
};
