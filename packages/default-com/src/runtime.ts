import { quietly } from "@ownside/core/async";

import { attributionKeeper } from "./attribution.js";
import { clickableReport } from "./clickable.js";
import type { ConsentKeeper } from "./consent.js";
import type { Visit } from "./context.js";
import { createDiagnostics } from "./diagnostics.js";
import { handoffs } from "./handoff.js";
import type { PendingScheduler } from "./handoff.js";
import { resolveMode } from "./loader-theme.js";
import { loaderManager } from "./loader.js";
import { modalReporter } from "./modal-reports.js";
import { build, formRoutes, mainEndpoint, originsOf } from "./protocol.js";
import { schedulerBus } from "./scheduler-bus.js";
import { loadStyle } from "./scheduler-style.js";
import type { SchedulerStyle } from "./scheduler-style.js";
import { schedulers } from "./scheduler.js";
import { sessionKeeper } from "./session.js";
import type { SubmitterContext } from "./submitter.js";
import { treeTracker } from "./trees.js";
import { visitDetails } from "./visit.js";
import { visitorKeeper } from "./visitor.js";
import { warmups } from "./warmup.js";
import { createWire } from "./wire.js";
import type { Distribution } from "./wire.js";

/** What a page can change while its client runs. */
export interface AccountOptions {
  endpoint?: string | undefined;
  formsEndpoint?: string | undefined;
  publicKey: string;
  schedulerHandoffVerifyKey?: string | undefined;
  schedulerOrigins?: string[] | undefined;
}
export interface RuntimeOptions {
  account: AccountOptions;
  brandFonts: boolean;
  consent: ConsentKeeper;
  distribution: Distribution;
  signal: AbortSignal;
  visitorId: (() => Promise<string>) | undefined;
  /** How long the page took to set its key. */
  waited: number | undefined;
}

const addresses = ({ endpoint, formsEndpoint, publicKey }: AccountOptions) => ({
  endpoint: endpoint || mainEndpoint,
  formsEndpoint,
  publicKey,
});
/** Create the parts that Default's pixel and its Forms SDK have in common. */
export const createRuntime = ({
  account: first,
  brandFonts,
  consent,
  distribution,
  signal,
  visitorId,
  waited,
}: RuntimeOptions) => {
  let account = first;
  const wire = createWire({
    ...addresses(first),
    consent,
    distribution,
    isOpen: () => !signal.aborted,
    signal,
  });
  wire.waited = waited;
  const isAllowed = () => consent.state.analytics;
  const attribution = attributionKeeper(isAllowed);
  const visitor = visitorKeeper(consent, visitorId);
  const session = sessionKeeper({
    consent,
    details: visitDetails,
    visitor,
    wire,
  });
  const visit: Visit = { attribution, consent, session, visitor, wire };
  const bus = schedulerBus(signal, wire.reject);
  const allowed = () =>
    account.schedulerOrigins ?? originsOf(addresses(account).endpoint);
  bus.setOrigins(allowed());
  const style: SchedulerStyle = {
    colors: undefined,
    formIds: [],
    logo: undefined,
  };
  const loaders = loaderManager(signal, style, brandFonts);
  const { reject } = wire;
  const context: SubmitterContext = {
    bus,
    canRepeat: () => wire.canRepeat,
    handoffs: handoffs({
      attribution,
      reject,
      verifyKey: () => account.schedulerHandoffVerifyKey,
    }),
    isPixel: distribution === "index",
    loaders,
    reject,
    reports: modalReporter(wire, loaders, signal),
    schedulers: schedulers({ attribution, bus, loaders, reject, signal }),
    signal,
    visit,
    warmups: warmups(signal),
  };

  let styleVersion = 0;
  const refreshStyle = async (isExplicit: boolean) => {
    styleVersion += 1;
    const asked = styleVersion;
    const next: SchedulerStyle = { ...style };
    await quietly(loadStyle(wire, next, isExplicit));
    if (asked === styleVersion && !signal.aborted) {
      Object.assign(style, next);
      loaders.repaint();
    }
  };
  const showPending = (
    { config, theme, timing, url }: PendingScheduler,
    isAutomatic: boolean
  ) => {
    const clickable = timing
      ? clickableReport({
          attempt: timing,
          bus,
          listener: timing.listener,
          signal,
          timing,
          wire,
        })
      : undefined;
    try {
      const { cover } = loaders.open({
        isShown: true,
        mode: resolveMode(theme),
        target: undefined,
      });
      const options = { config, cover, theme, watcher: clickable?.watcher };
      if (isAutomatic) {
        context.schedulers.showAutomatic(url, options);
      } else {
        context.schedulers.show(url, true, options);
      }
    } finally {
      clickable?.dispose("mount_failed");
    }
  };
  /** Learn which features the account has without asking about forms. */
  const askCapability = () => {
    void wire.ask(
      formRoutes.knownForms,
      {
        diagnostics: { build, pathnameNormalized: false },
        purpose: "capability",
      },
      { explicit: true }
    );
  };
  return {
    askCapability,
    configure(next: AccountOptions) {
      account = next;
      wire.configure(addresses(next));
      bus.setOrigins(allowed());
      askCapability();
    },
    context,
    diagnostics: createDiagnostics(),
    /** Forget the visitor, because analytics consent was withdrawn. */
    forget() {
      attribution.forget();
      visitor.forget();
      session.forget();
      context.warmups.forget();
    },
    /** The hosts that requests and schedulers will need. */
    hosts: () => {
      const { endpoint, formsEndpoint } = addresses(account);
      return { allowed: allowed(), endpoint, formsEndpoint };
    },
    refreshStyle,
    /** Drop IDs that another tab has replaced. */
    renew() {
      visitor.drop();
      session.drop();
      attribution.forget();
    },
    /** Open a scheduler that the previous page left for this one. */
    async resumeHandoff(isAutomatic: boolean) {
      const pending = await quietly(context.handoffs.receive());
      if (pending && !signal.aborted) {
        showPending(pending, isAutomatic);
      }
    },
    signal,
    style,
    trees: treeTracker(signal),
    visit,
  };
};
export type Runtime = ReturnType<typeof createRuntime>;
