import { exposeGlobal, installOnce, later } from "@ownside/core/client";
import { installations } from "@ownside/core/lifecycle";

import { createCore } from "./client.js";
import type {
  DefaultComAccount,
  DefaultComClient,
  DefaultComOptions,
} from "./client.js";
import { followSnippet } from "./consent.js";
import type { DefaultComSnippet, FormFilter } from "./settings.js";

export type {
  DefaultComAccount,
  DefaultComClient,
  DefaultComOptions,
} from "./client.js";
export type { PageFormOptions } from "./page-forms.js";
export { build } from "./protocol.js";
export type { SchedulerEvent, SchedulerHandler } from "./scheduler-bus.js";
export type {
  DefaultComConsent,
  DefaultComSnippet,
  DisplayMode,
  FormFilter,
  HandoffConfig,
  IdentifyVisitor,
  IntentVisitor,
  InteractionOptions,
  RoutedForm,
  SchedulerLook,
  SubmitFormOptions,
  SubmitFormResult,
} from "./settings.js";

/** Create a client that neither reads nor writes page globals. */
export const createDefaultCom = (
  options: DefaultComOptions
): DefaultComClient => {
  if (!options.publicKey) {
    throw new TypeError("A public key of Default is required");
  }
  const { client, start } = createCore(options, { filter: () => options });
  start();
  return client;
};

/** The global of Default's pixel. */
export type DefaultPixel = Pick<
  DefaultComClient,
  "on" | "scheduler" | "submitForm"
>;
/** The global of Default's Forms SDK. */
export interface DefaultPixelSdk extends DefaultPixel {
  init: (account: DefaultComAccount) => void;
  recordFormInteraction: DefaultComClient["recordFormInteraction"];
  setConsent: DefaultComClient["setConsent"];
}
interface Host extends Window {
  DefaultPixel?: DefaultPixel;
  DefaultPixelSDK?: DefaultPixelSdk;
  __defaultPixel__?: DefaultComSnippet;
  __dft_form_capture_owner?: string;
  __dft_loaded?: boolean;
  __dft_sdk_loaded?: boolean;
}
export interface DefaultComInstallation extends DefaultComClient {
  readonly DefaultPixel: DefaultPixel;
  readonly DefaultPixelSDK: DefaultPixelSdk;
}
const registry = installations<Host, DefaultComInstallation>();
const keyInterval = 200;
const keyChecks = 25;

const accountOf = (
  { autoDisplayScheduler, ...own }: DefaultComInstallOptions,
  snippet: DefaultComSnippet | undefined
): DefaultComAccount | undefined => {
  const publicKey = own.publicKey || snippet?.key;
  return publicKey
    ? {
        autoDisplayScheduler:
          autoDisplayScheduler ?? snippet?.autoDisplayScheduler,
        endpoint: own.endpoint ?? snippet?.endpoint,
        formsEndpoint: own.formsEndpoint ?? snippet?.formsEndpoint,
        publicKey,
        schedulerHandoffVerifyKey:
          own.schedulerHandoffVerifyKey ?? snippet?.schedulerHandoffVerifyKey,
        schedulerOrigins: own.schedulerOrigins ?? snippet?.schedulerOrigins,
      }
    : undefined;
};
export type DefaultComInstallOptions = Partial<DefaultComOptions>;

/**
 * Take the place of Default's scripts. Settings that are not passed come from
 * `window.__defaultPixel__`, which may also set its key up to five seconds later.
 */
export const installDefaultCom = (
  options: DefaultComInstallOptions = {}
): DefaultComInstallation => {
  const host: Host = window;
  return installOnce(registry, host, () => {
    if (host.DefaultPixel ?? host.DefaultPixelSDK) {
      throw new Error("Default is already installed");
    }
    const lifetime = new AbortController();
    const cleanup: (() => void)[] = [];
    let waited: number | undefined;
    const core = createCore(
      { ...options, publicKey: undefined },
      {
        filter: (): FormFilter => ({ ...host.__defaultPixel__, ...options }),
        waited: () => waited,
      }
    );
    const { client, configure, setConsent, start } = core;
    const { dispose, on, recordFormInteraction, scheduler, submitForm } =
      client;

    let hasStarted = false;
    const begin = (account: DefaultComAccount) => {
      if (!hasStarted) {
        hasStarted = true;
        start();
        const snippet = host.__defaultPixel__;
        if (snippet) {
          cleanup.push(followSnippet(snippet, setConsent, options.consent));
        }
      }
      configure(account);
    };
    const startedAt = Date.now();
    const look = (checks: number) => {
      const account = accountOf(options, host.__defaultPixel__);
      if (hasStarted) {
        return;
      }
      if (account) {
        waited = checks > 0 ? Date.now() - startedAt : undefined;
        begin(account);
      } else if (checks < keyChecks) {
        later(lifetime.signal, keyInterval, () => look(checks + 1));
      }
    };

    const pixel: DefaultPixel = { on, scheduler, submitForm };
    const sdk: DefaultPixelSdk = {
      ...pixel,
      init(account) {
        if (account.publicKey) {
          begin(account);
        }
      },
      recordFormInteraction,
      setConsent(consent) {
        const snippet = host.__defaultPixel__;
        if (hasStarted && snippet?.setConsent) {
          snippet.setConsent(consent);
        } else {
          setConsent(consent);
        }
      },
    };
    cleanup.push(
      exposeGlobal(host, "DefaultPixel", pixel),
      exposeGlobal(host, "DefaultPixelSDK", sdk),
      exposeGlobal(host, "__dft_loaded", true),
      exposeGlobal(host, "__dft_sdk_loaded", true),
      exposeGlobal(host, "__dft_form_capture_owner", "index")
    );
    look(0);
    return Object.assign(client, {
      DefaultPixel: pixel,
      DefaultPixelSDK: sdk,
      dispose() {
        lifetime.abort();
        dispose();
        for (const undo of cleanup) {
          undo();
        }
      },
    });
  });
};
