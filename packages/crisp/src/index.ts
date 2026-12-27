import { exposeGlobal, installOnce } from "@ownside/core/client";
import { installations as createRegistry } from "@ownside/core/lifecycle";
import { compact, fieldsOf, isFlag, textOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import { createEngine } from "./client.js";
import type { CrispApi, CrispCommand } from "./commands.js";
import type { CrispOptions } from "./options.js";

export type { PageRecorder, RecordedEvent } from "./browsing.js";
export { createCrisp } from "./client.js";
export type { CrispApi, CrispArgument, CrispCommand } from "./commands.js";
export type { CrispEvent, CrispHandler } from "./events.js";
export { crispLabels } from "./labels.js";
export type { CrispLabels } from "./labels.js";
export type { CrispOptions, CrispPlatform } from "./options.js";

type Globals = Window & {
  $crisp?: CrispApi | CrispCommand[];
  CRISP_COOKIE_DOMAIN?: string;
  CRISP_COOKIE_EXPIRE?: number;
  CRISP_READY_TRIGGER?: () => void;
  CRISP_RUNTIME_CONFIG?: Fields;
  CRISP_TOKEN_ID?: string | null;
  CRISP_WEBSITE_ID?: string;
};
export type InstallCrispOptions = Partial<CrispOptions>;

/** Read the settings that Crisp's own snippet puts on the page. */
const pageOptions = (host: Globals): Partial<CrispOptions> => {
  const config = fieldsOf(host.CRISP_RUNTIME_CONFIG);
  const flag = (name: string) => {
    const value = config[name];
    return isFlag(value) ? value : undefined;
  };
  const values = compact({
    cookieDomain: host.CRISP_COOKIE_DOMAIN,
    cookieExpiry: host.CRISP_COOKIE_EXPIRE,
    crossOriginCookies: flag("cross_origin_cookies"),
    disableFullView: flag("disable_full_view"),
    hideBranding: flag("hide_branding"),
    locale: textOf(config.locale),
    lockFullView: flag("lock_full_view"),
    lockMaximized: flag("lock_maximized"),
    sessionId: textOf(config.session_id),
    sessionMerge: flag("session_merge"),
    sessionToken: textOf(config.session_token),
    tokenId: host.CRISP_TOKEN_ID ?? undefined,
    websiteId: host.CRISP_WEBSITE_ID,
  });
  // SAFETY: Every value has the type of the option with the same name.
  return values as Partial<CrispOptions>;
};

const createInstallation = (host: Globals, given: InstallCrispOptions) => {
  const settings = { ...pageOptions(host), ...given };
  const engine = createEngine({
    ...settings,
    onReady() {
      given.onReady?.();
      host.CRISP_READY_TRIGGER?.();
    },
    websiteId: settings.websiteId ?? "",
  });
  const queued = Array.isArray(host.$crisp) ? host.$crisp : [];
  for (const command of queued) {
    engine.api.push(command);
  }
  const restore = exposeGlobal(host, "$crisp", engine.api);
  return {
    command: engine.api,
    consent: engine.consent,
    dispose() {
      engine.dispose();
      restore();
    },
    flush: engine.flush,
    get sessionId() {
      return engine.sessionId;
    },
  };
};

export type CrispInstallation = ReturnType<typeof createInstallation>;
const installations = createRegistry<Globals, CrispInstallation>();

/** Replace Crisp's script. Options win over the globals of the snippet. */
export const installCrisp = (options: InstallCrispOptions = {}) => {
  const host: Globals = window;
  return installOnce(installations, host, () =>
    createInstallation(host, options)
  );
};
