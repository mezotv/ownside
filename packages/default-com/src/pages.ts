import { quietly } from "@ownside/core/async";
import { later } from "@ownside/core/client";
import { observeHistory } from "@ownside/core/navigation";
import { fieldsOf, isFields } from "@ownside/core/values";

import { currentCampaign } from "./attribution.js";
import type { FormKit } from "./form-kit.js";
import { websiteIntent } from "./intent.js";
import { pagePath, parseKnownForms } from "./known-forms.js";
import type { PageForms } from "./page-forms.js";
import { isFormless, isRecorded } from "./page-rules.js";
import { build, formRoutes, visitRoutes } from "./protocol.js";
import type { Runtime } from "./runtime.js";
import type { IdentifyVisitor } from "./settings.js";
import { pageStatus } from "./visit.js";
import { isGood } from "./wire.js";

const routeDelay = 50;

const watchRoutes = (signal: AbortSignal, changed: () => void) => {
  let cancel: (() => void) | undefined;
  const note = () => {
    cancel?.();
    cancel = later(signal, routeDelay, () => {
      window.dispatchEvent(new Event("__dft-route-change"));
      changed();
    });
  };
  const undo = observeHistory(history, note);
  signal.addEventListener("abort", undo, { once: true });
  window.addEventListener("popstate", note, { signal });
  window.addEventListener("hashchange", note, { signal });
};

interface PageOptions {
  forms: PageForms | undefined;
  identify: IdentifyVisitor | undefined;
  kit: FormKit;
  runtime: Runtime;
}
/** Follow a visitor through the site, as Default's pixel does. */
export const followPages = ({ forms, identify, kit, runtime }: PageOptions) => {
  const { diagnostics, refreshStyle, signal, visit } = runtime;
  const { consent, session, visitor, wire } = visit;
  const { knowledge, policy } = kit;
  const askIntent = websiteIntent({ consent, identify, signal, visitor, wire });
  let hasStyle = false;
  let lastUrl: string | undefined;
  let isNormalized = false;
  let started: Promise<void> | undefined;

  const flushDiagnostics = () => {
    const report = diagnostics.take();
    if (report) {
      wire.beacon(formRoutes.knownForms, {
        diagnostics: { build, pathnameNormalized: isNormalized, ...report },
        diagnosticsOnly: true,
        publicKey: wire.publicKey,
      });
    }
  };
  const setCapturing = () => {
    const isCapturing = isRecorded();
    if (!isCapturing) {
      flushDiagnostics();
    }
    wire.isCapturing = isCapturing;
  };
  const styleOnce = () => {
    if (!hasStyle && !isFormless()) {
      hasStyle = true;
      void refreshStyle(true);
    }
  };
  const listen = () => {
    if (wire.isCapturing || policy.isOpen) {
      forms?.refresh();
    }
  };

  const askKnownForms = async () => {
    const { pathname } = location;
    const path = pagePath(pathname);
    isNormalized = path !== pathname;
    const version = knowledge.ask(pathname);
    if (!isRecorded()) {
      knowledge.answer(null, version);
      return;
    }
    const answer = await wire.ask(
      formRoutes.knownForms,
      {
        diagnostics: {
          build,
          pathnameNormalized: isNormalized,
          ...diagnostics.take(),
        },
        pathname: path,
      },
      { explicit: true }
    );
    if (!answer || !isGood(answer.status)) {
      knowledge.answer(null, version);
      return;
    }
    if (answer.body === undefined) {
      diagnostics.rejected(0);
      knowledge.answer(null, version);
      return;
    }
    const { knownForms } = fieldsOf(answer.body);
    if (knownForms === null) {
      knowledge.answer(null, version);
      return;
    }
    const { invalid, known } = parseKnownForms(
      isFields(knownForms) ? knownForms : undefined
    );
    if (!known) {
      diagnostics.rejected(invalid);
    }
    knowledge.answer(known, version);
  };
  const countPage = () => {
    const { href } = location;
    if (!consent.state.analytics || lastUrl === href) {
      return;
    }
    lastUrl = href;
    const { id, isNew } = session.touch();
    wire.beacon(visitRoutes.page, {
      anonymousId: visitor.id,
      isNewSession: isNew,
      pageUrl: href,
      publicKey: wire.publicKey,
      referrer: document.referrer,
      responseStatus: pageStatus(),
      sessionId: id,
      ts: Date.now(),
      userAgent: navigator.userAgent,
      ...currentCampaign(),
    });
  };
  const identifyVisitor = () => {
    if (isRecorded()) {
      askIntent();
      session.reveal();
    }
  };
  const followExit = () => {
    window.addEventListener(
      "pagehide",
      ({ persisted }) => {
        if (persisted) {
          session.refresh();
        } else {
          session.leave();
        }
      },
      { signal }
    );
    document.addEventListener(
      "visibilitychange",
      () => {
        if (document.visibilityState === "hidden") {
          session.refresh();
        } else {
          session.touch();
        }
      },
      { signal }
    );
  };

  const start = async () => {
    hasStyle = true;
    void refreshStyle(false);
    void askKnownForms();
    window.addEventListener("pagehide", flushDiagnostics, { signal });
    listen();
    forms?.catalog.start();
    await visitor.load();
    if (signal.aborted) {
      return;
    }
    session.start();
    countPage();
    identifyVisitor();
    followExit();
  };
  const askPolicy = (failed?: () => void) => {
    if (isRecorded() || isFormless()) {
      policy.skip();
      return false;
    }
    void policy.refresh(listen, failed);
    return true;
  };
  const routeChanged = async () => {
    askPolicy();
    setCapturing();
    if (!isRecorded()) {
      styleOnce();
      return;
    }
    if (!started) {
      started = start();
      return;
    }
    await quietly(started);
    if (signal.aborted) {
      return;
    }
    listen();
    void askKnownForms();
    forms?.catalog.restart();
    lastUrl = undefined;
    countPage();
    identifyVisitor();
  };

  const isAsking = askPolicy(runtime.askCapability);
  if (!isRecorded()) {
    if (isFormless()) {
      void refreshStyle(true);
    } else {
      styleOnce();
    }
    if (!isAsking) {
      runtime.askCapability();
    }
  }
  setCapturing();
  void runtime.resumeHandoff(true);
  watchRoutes(signal, () => {
    void routeChanged();
  });
  if (isRecorded()) {
    started = start();
  }
  return {
    /** The visitor accepted marketing after the pixel had started. */
    async marketingGranted() {
      session.requestReveal();
      if (started && isRecorded()) {
        await quietly(started);
        if (!signal.aborted && consent.state.marketing) {
          identifyVisitor();
        }
      }
    },
  };
};
