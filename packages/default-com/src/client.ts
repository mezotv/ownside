import { quietly } from "@ownside/core/async";
import { consentGate, pendingWork } from "@ownside/core/client";

import { forgetAttribution } from "./attribution.js";
import { forgetSkips } from "./catalog-skips.js";
import { consentKeeper, refusesAnalytics } from "./consent.js";
import type { ConsentState } from "./consent.js";
import { formKit } from "./form-kit.js";
import { recordInteraction, startFormsSdk } from "./forms-sdk.js";
import { forgetHandoff } from "./handoff.js";
import { pageForms } from "./page-forms.js";
import type { PageFormOptions } from "./page-forms.js";
import { followPages } from "./pages.js";
import { forgetPictures } from "./pictures.js";
import { earlyHosts, preconnect } from "./preconnect.js";
import { createRuntime } from "./runtime.js";
import type { AccountOptions, Runtime } from "./runtime.js";
import type { SchedulerEvent, SchedulerHandler } from "./scheduler-bus.js";
import { submitForm } from "./sdk-submit.js";
import type {
  ConsentSource,
  DefaultComConsent,
  DisplayMode,
  FormFilter,
  HandoffConfig,
  IdentifyVisitor,
  InteractionOptions,
  SchedulerLook,
  SubmitFormOptions,
  SubmitFormResult,
} from "./settings.js";
import { forget, writeTab } from "./store.js";
import type { Distribution } from "./wire.js";

export interface DefaultComOptions extends FormFilter {
  /** Open the scheduler that a submission leads to. Defaults to true. */
  autoDisplayScheduler?: DisplayMode;
  /** Load the account's web fonts from Google for messages about errors. Defaults to false. */
  brandFonts?: boolean;
  /**
   * What the visitor permits. It replaces the choice that Default keeps in a cookie.
   * Without either, everything is permitted. `analytics: false` means that the visitor
   * has not answered yet: nothing is sent, stored or deleted until `setConsent`.
   */
  consent?: DefaultComConsent;
  /**
   * Keep running without analytics consent, as Default's scripts do: submissions are
   * sent with IDs that last for the page. By default, a refusal stops everything.
   */
  cookieless?: boolean;
  /** Default's API. Change it to use your own proxy. */
  endpoint?: string;
  /** Record the forms of the page. By default, only `submitForm` sends answers. */
  forms?: PageFormOptions;
  /** Another host for requests about forms. */
  formsEndpoint?: string;
  /** Identify visitors with Vector on pages where the account uses Website Intent. */
  identify?: IdentifyVisitor;
  /** Behave like Default's pixel, or like its Forms SDK. Defaults to `pixel`. */
  product?: "forms-sdk" | "pixel";
  /** The public key of your workspace. */
  publicKey: string;
  /** Checks schedulers that a page of another site handed over in its address. */
  schedulerHandoffVerifyKey?: string;
  /** Origins whose schedulers may report events. */
  schedulerOrigins?: string[];
  /** Provide the ID of a new visitor. By default, it is random. */
  visitorId?: () => Promise<string>;
}
/** Settings that `DefaultPixelSDK.init` can change. */
export interface DefaultComAccount extends AccountOptions {
  autoDisplayScheduler?: DisplayMode | undefined;
}
interface CoreOptions extends Omit<DefaultComOptions, "publicKey"> {
  publicKey?: string | undefined;
}
interface CoreHooks {
  /** Values that the page may change at any time. */
  filter: () => FormFilter;
  /** How long the page took to set its key. */
  waited?: () => number | undefined;
}
interface Subscription {
  attached: AbortController;
  handler: SchedulerHandler;
  type: SchedulerEvent;
}
const closeNothing = () => {
  // No scheduler was opened.
};
const refusal = (error: string): SubmitFormResult => ({
  error,
  status: 0,
  success: false,
});

const whenParsed = (signal: AbortSignal, task: () => void) => {
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", task, { once: true, signal });
  } else {
    task();
  }
};
/** Another tab started afresh, so this tab's IDs are out of date. */
const dropTabCopies = () => {
  for (const name of ["aid", "sid", "la"]) {
    writeTab(name, null);
  }
  forgetAttribution();
};
const forgetVisit = () => {
  for (const name of ["aid", "sid", "la", "lr"]) {
    forget(name);
  }
  writeTab("wi", null);
  forgetAttribution();
  forgetSkips();
  forgetPictures();
  forgetHandoff();
};

export const createCore = (options: CoreOptions, hooks: CoreHooks) => {
  const {
    brandFonts = false,
    cookieless = false,
    forms: formOptions,
    identify,
    product = "pixel",
    visitorId,
  } = options;
  const distribution: Distribution = product === "pixel" ? "index" : "sdk";
  let account: DefaultComAccount | undefined = options.publicKey
    ? { ...options, publicKey: options.publicKey }
    : undefined;
  let mode = options.autoDisplayScheduler ?? true;
  let isDisposed = false;
  /** False until both the saved and the passed choice are known. */
  let isDecided = false;
  /** The page chose about analytics before the client had its key. */
  let isAnswered = false;
  const consent = consentKeeper(distribution);
  let runtime: Runtime | undefined;
  let marketingGranted: (() => Promise<void> | void) | undefined;
  const subscriptions = new Set<Subscription>();
  const work = pendingWork();

  const attach = ({ attached, handler, type }: Subscription) => {
    runtime?.context.bus.listen(type, handler, {
      signal: AbortSignal.any([attached.signal, runtime.signal]),
    });
  };
  const startPixel = (current: Runtime) => {
    const { endpoint, formsEndpoint } = current.hosts();
    preconnect(
      [endpoint, formsEndpoint, ...earlyHosts(endpoint)],
      current.signal
    );
    const kit = formKit({
      filter: hooks.filter,
      mode: () => mode,
      runtime: current,
    });
    const pages = followPages({
      forms: formOptions ? pageForms(current, kit, formOptions) : undefined,
      identify,
      kit,
      runtime: current,
    });
    ({ marketingGranted } = pages);
  };
  const startSdk = (current: Runtime) => {
    const kit = formKit({
      filter: hooks.filter,
      mode: () => mode,
      runtime: current,
    });
    ({ marketingGranted } = startFormsSdk({
      kit,
      runtime: current,
      scope: formOptions?.scope,
    }));
  };

  const gate = consentGate((signal) => {
    if (!account) {
      return;
    }
    const current = createRuntime({
      account,
      brandFonts,
      consent,
      distribution,
      signal,
      visitorId,
      waited: hooks.waited?.(),
    });
    runtime = current;
    signal.addEventListener(
      "abort",
      () => {
        runtime = undefined;
        marketingGranted = undefined;
      },
      { once: true }
    );
    for (const subscription of subscriptions) {
      attach(subscription);
    }
    if (product === "pixel") {
      whenParsed(signal, () => startPixel(current));
    } else {
      startSdk(current);
    }
  });
  const update = ({ analytics }: ConsentState) => {
    if (account && isDecided) {
      gate.consent(analytics || cookieless);
    }
  };
  consent.listen({
    changed(state, previous) {
      if (previous.analytics && !state.analytics) {
        runtime?.forget();
        forgetVisit();
      }
      update(state);
      if (state.marketing && !previous.marketing) {
        void marketingGranted?.();
      }
    },
    renewed() {
      runtime?.renew();
      dropTabCopies();
    },
  });

  const on = (type: SchedulerEvent, handler: SchedulerHandler) => {
    const attached = new AbortController();
    const subscription = { attached, handler, type };
    if (!isDisposed) {
      subscriptions.add(subscription);
      attach(subscription);
    }
    return () => {
      subscriptions.delete(subscription);
      attached.abort();
    };
  };
  const listener = (type: SchedulerEvent) => (handler: SchedulerHandler) =>
    on(type, handler);
  const setConsent = (choice: DefaultComConsent, source?: ConsentSource) => {
    // After disposal a refusal still counts, and deletes what the client left.
    if (isDisposed && !refusesAnalytics(choice)) {
      return;
    }
    isAnswered ||= choice.analytics !== undefined;
    consent.set(choice, source);
    if (refusesAnalytics(choice)) {
      // Without an earlier permission no change is reported, but IDs can still be there.
      forgetVisit();
    }
  };
  return {
    client: {
      dispose() {
        isDisposed = true;
        gate.dispose();
        for (const { attached } of subscriptions) {
          attached.abort();
        }
        subscriptions.clear();
      },
      /** Resolves once the submissions that `submitForm` started have ended. */
      flush: work.settled,
      /** Follow what visitors do in a scheduler. Returns a function that stops it. */
      on,
      /** Tell Default what a visitor entered into a field. */
      async recordFormInteraction(interaction: InteractionOptions) {
        if (runtime) {
          await work.track(recordInteraction(runtime, interaction));
        }
      },
      scheduler: {
        /** Open a scheduler over the page or in an element. Returns a function that closes it. */
        display(
          url: string,
          place: DisplayMode = true,
          config?: HandoffConfig,
          look?: SchedulerLook
        ) {
          const close = runtime?.context.schedulers.show(url, place, {
            ...look,
            config,
          });
          return close ? () => close() : closeNothing;
        },
        onClosed: listener("closed"),
        onDisplayed: listener("displayed"),
        onMeetingBooked: listener("meeting_booked"),
        onMeetingCancelled: listener("meeting_cancelled"),
        onMeetingTimeout: listener("meeting_timeout"),
        onSlotsReady: listener("slots_ready"),
      },
      /** Change what the visitor permits. */
      setConsent: (choice: DefaultComConsent) => setConsent(choice),
      /** Send answers to Default, and open the scheduler that it names. */
      async submitForm(form: SubmitFormOptions): Promise<SubmitFormResult> {
        if (!runtime) {
          return refusal(
            account
              ? "The client is stopped, or the visitor refused consent"
              : "SDK not initialized — call DefaultPixelSDK.init() first"
          );
        }
        const { context, trees } = runtime;
        const sent = submitForm(context, trees, form, mode);
        const settle = async () => {
          await sent;
        };
        void quietly(work.track(settle()));
        return await sent;
      },
    },
    /** Start with an account, or use another one from now on. */
    configure(next: DefaultComAccount) {
      account = next;
      mode = next.autoDisplayScheduler ?? mode;
      if (runtime) {
        runtime.configure(next);
      } else {
        update(consent.state);
      }
    },
    setConsent,
    /** Apply the saved choice, and start if it permits that. */
    start() {
      consent.load();
      if (options.consent && !isAnswered) {
        if (refusesAnalytics(options.consent)) {
          consent.hold(options.consent);
        } else {
          consent.set(options.consent);
        }
      }
      isDecided = true;
      update(consent.state);
    },
  };
};
export type DefaultComCore = ReturnType<typeof createCore>;
export type DefaultComClient = DefaultComCore["client"];
