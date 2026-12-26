import { later } from "@ownside/core/client";
import type { Fields } from "@ownside/core/values";

import { decide, isTranslation, textOfCatalog } from "./catalog-decision.js";
import type { Decision } from "./catalog-decision.js";
import { schedulerHost, skipReports } from "./catalog-skips.js";
import { formContext } from "./context.js";
import type { Visit } from "./context.js";
import type { Diagnostics } from "./diagnostics.js";
import { isIgnored, isWithin } from "./form-dom.js";
import { asRecords, catalogOf, legacyFields } from "./form-fields.js";
import type { CatalogField, FormCatalog } from "./form-fields.js";
import { printOf } from "./form-hash.js";
import type { FormIdentity } from "./form-identity.js";
import { isForeignForm, isGate } from "./html-forms.js";
import type { FormKnowledge } from "./known-forms.js";
import { pagePath } from "./known-forms.js";
import type { PageChecks } from "./page-status.js";
import type { Pictures } from "./pictures.js";
import { formRoutes } from "./protocol.js";
import { isTranslated, withoutTexts } from "./translation.js";
import type { TreeTracker } from "./trees.js";
import { pageTitle } from "./visit.js";

const scanDelay = 200;
const longestDelay = 1000;
const answerLimit = 3000;
const emptyLimit = 5000;
const settleTime = 500;
const mostSubmitted = 25;

/** A form as it was when the visitor submitted it. */
interface Submission {
  catalog: FormCatalog;
  isTranslated: boolean;
  legacy: CatalogField[] | undefined;
  url: string;
}
interface Sent {
  decision: Decision;
  /** Only the labels differ from the catalog, so its picture stays valid. */
  isTranslation: boolean;
  text: string;
}
interface Wait {
  cancel: () => void;
  submission: Submission | undefined;
  text: string;
}
interface CatalogOptions {
  checks: PageChecks;
  diagnostics: Diagnostics;
  identity: FormIdentity;
  knowledge: FormKnowledge;
  pictures: Pictures;
  scope: ParentNode;
  signal: AbortSignal;
  trees: TreeTracker;
  visit: Visit;
}

/** Scan soon. Many changes in a row cause one scan, at least every second. */
const scanTimer = (signal: AbortSignal) => {
  let cancel: (() => void) | undefined;
  let requestedAt: number | undefined;
  let run: (() => void) | undefined;
  return {
    connect(task: () => void) {
      run = task;
    },
    request() {
      const now = performance.now();
      requestedAt ??= now;
      cancel?.();
      const delay = Math.min(scanDelay, longestDelay - (now - requestedAt));
      cancel = later(signal, Math.max(0, delay), () => {
        requestedAt = undefined;
        run?.();
      });
    },
  };
};

/** Report the fields of the page's forms if Default's catalog does not know them. */
export const formCatalog = ({
  checks,
  diagnostics,
  identity,
  knowledge,
  pictures,
  scope,
  signal,
  trees,
  visit,
}: CatalogOptions) => {
  const { consent, wire } = visit;
  const skips = skipReports({ consent, knowledge, wire });
  const emptySince = new WeakMap<HTMLFormElement, number>();
  const submitted = new Map<HTMLFormElement, Submission>();
  let sent = new WeakMap<HTMLFormElement, Sent>();
  let waits = new Map<HTMLFormElement, Wait>();
  let generation = 0;
  let isStarted = false;
  let isUnanswered = false;
  const timer = scanTimer(signal);

  const read = (form: HTMLFormElement) =>
    catalogOf(form, (element, fields) =>
      identity.identify(element, printOf(fields))
    );
  const judge = (
    form: HTMLFormElement,
    catalog: FormCatalog,
    submission: Submission | undefined
  ) =>
    decide(
      knowledge.current,
      catalog,
      submission ? submission.legacy : legacyFields(form),
      submission !== undefined
    );
  const stopWait = (form: HTMLFormElement) => {
    waits.get(form)?.cancel();
    waits.delete(form);
  };
  const send = (
    form: HTMLFormElement,
    text: string,
    decision: Decision,
    { hasTexts = true, isTranslation: isForeign = false } = {}
  ) => {
    const { pageUrl: _url, ...context } = formContext(visit);
    const { analytics } = consent.state;
    const catalog = hasTexts
      ? { ...decision.catalog, fields: asRecords(decision.catalog.fields) }
      : withoutTexts(decision.catalog);
    const { hostname, origin, pathname } = location;
    const pageUrl = origin + pathname;
    const report: Fields = {
      ...catalog,
      ...(analytics
        ? { ...context, pageTitle: pageTitle() }
        : { publicKey: wire.publicKey, ts: context.ts }),
      detectedAt: new Date().toISOString(),
      domain: hostname,
      pageUrl,
      pathname,
      url: pageUrl,
    };
    if (decision.isLegacy) {
      report.legacyShape = true;
    }
    wire.beacon(formRoutes.catalog, report);
    if (isForeign) {
      diagnostics.picture("translated");
    } else if (form.isConnected) {
      pictures.sent(form, decision);
    }
    sent.set(form, { decision, isTranslation: isForeign, text });
    stopWait(form);
  };

  /** Labels can still change, so wait until the form keeps its text. */
  const settle = (
    form: HTMLFormElement,
    text: string,
    submission: Submission | undefined
  ) => {
    const current = waits.get(form);
    if (current) {
      if (!submission && current.submission) {
        return;
      }
      if (current.text === text) {
        current.submission = submission ?? current.submission;
        return;
      }
      stopWait(form);
    }
    const finish = () => {
      const given = waits.get(form)?.submission;
      waits.delete(form);
      if (
        !wire.isCapturing ||
        (given ? given.url !== location.href : isForeignForm(form))
      ) {
        return;
      }
      const catalog = given?.catalog ?? read(form);
      const latest = textOfCatalog(catalog);
      if (catalog.fields.length === 0 || sent.get(form)?.text === latest) {
        return;
      }
      const decision = judge(form, catalog, given);
      if (
        decision.reason !== "content_drift" ||
        (given?.isTranslated ?? false) ||
        isTranslated(form)
      ) {
        return;
      }
      if (latest !== text) {
        settle(form, latest, given);
        return;
      }
      const isForeign = isTranslation(
        knowledge.current,
        decision.catalog.fields
      );
      send(form, latest, decision, {
        hasTexts: !isForeign,
        isTranslation: isForeign,
      });
    };
    waits.set(form, {
      cancel: later(signal, settleTime, finish),
      submission,
      text,
    });
  };

  const settleOrSend = (
    form: HTMLFormElement,
    text: string,
    decision: Decision,
    submission: Submission | undefined
  ) => {
    const isForeign = submission?.isTranslated || isTranslated(form);
    if (decision.reason !== "content_drift") {
      send(form, text, decision, { hasTexts: !isForeign });
    } else if (isForeign) {
      stopWait(form);
    } else {
      settle(form, text, submission);
    }
  };
  /** A form without fields can be waiting for a script that adds them. */
  const isStillEmpty = (form: HTMLFormElement) => {
    const since = emptySince.get(form);
    if (since === undefined) {
      emptySince.set(form, Date.now());
      later(signal, emptyLimit, timer.request);
      return false;
    }
    return Date.now() - since >= emptyLimit;
  };
  const consider = (form: HTMLFormElement, submission?: Submission) => {
    if (!submission && isForeignForm(form)) {
      if (isGate(form)) {
        skips.report("password_gate", "");
      }
      return;
    }
    const catalog = submission?.catalog ?? read(form);
    if (catalog.fields.length === 0) {
      const name = catalog.formName ?? catalog.formIdentifier ?? "";
      const detail = skips.detail("no_fields", name.trim());
      if (isStillEmpty(form)) {
        skips.report("no_fields", detail);
      }
      return;
    }
    emptySince.delete(form);
    const text = textOfCatalog(catalog);
    const earlier = sent.get(form);
    if (earlier?.text === text) {
      if (!earlier.isTranslation && form.isConnected) {
        pictures.known(form, earlier.decision);
      }
      return;
    }
    const decision = judge(form, catalog, submission);
    const { reason } = decision;
    diagnostics.decided(
      reason,
      pagePath(location.pathname) !== location.pathname
    );
    if (decision.isSent) {
      settleOrSend(form, text, decision, submission);
    } else if (reason === "unchanged" && form.isConnected) {
      pictures.known(form, decision);
    }
  };

  const considerEmbeds = (document: Document) => {
    const frames = trees
      .treesOf(document)
      .slice(0, 1)
      .flatMap((tree) => [
        ...tree.querySelectorAll<HTMLIFrameElement>("iframe[src]"),
      ])
      .filter((frame) => isWithin(scope, frame) && !isIgnored(frame));
    for (const frame of frames) {
      const host = schedulerHost(
        frame.getAttribute("src") ?? "",
        document.baseURI
      );
      if (host) {
        const kind = "scheduler_embed";
        skips.report(kind, skips.detail(kind, host));
      }
    }
  };
  const scan = async () => {
    const started = generation;
    const { href } = location;
    const isStale = () =>
      signal.aborted || started !== generation || location.href !== href;
    if (!wire.isCapturing) {
      submitted.clear();
      return;
    }
    const isMissing = await checks.isMissing(href);
    if (isStale()) {
      return;
    }
    if (isMissing) {
      submitted.clear();
      return;
    }
    await knowledge.settled(signal, answerLimit);
    if (isStale()) {
      return;
    }
    isUnanswered = knowledge.current === null;
    if (!isUnanswered) {
      const waiting = [...submitted];
      submitted.clear();
      for (const [form, submission] of waiting) {
        if (submission.url === href) {
          consider(form, submission);
        }
      }
    }
    skips.restart();
    const documents = trees.documents();
    for (const form of documents.flatMap(trees.formsOf)) {
      if (isWithin(scope, form)) {
        consider(form);
      }
    }
    for (const document of documents) {
      considerEmbeds(document);
    }
  };
  timer.connect(() => {
    void scan();
  });
  const request = () => {
    if (isStarted) {
      timer.request();
    }
  };
  knowledge.listen((known) => {
    if (known && isUnanswered) {
      isUnanswered = false;
      request();
    }
  });

  const prepare = (form: HTMLFormElement) => {
    if (
      !isStarted ||
      !form.isConnected ||
      !wire.isCapturing ||
      isForeignForm(form)
    ) {
      return;
    }
    const catalog = read(form);
    if (catalog.fields.length === 0) {
      return;
    }
    const started = generation;
    const submission: Submission = {
      catalog,
      isTranslated: isTranslated(form),
      legacy: legacyFields(form),
      url: location.href,
    };
    return () => {
      if (
        started !== generation ||
        submission.url !== location.href ||
        !wire.isCapturing
      ) {
        return;
      }
      submitted.delete(form);
      if (knowledge.current && checks.known(submission.url) === false) {
        consider(form, submission);
        return;
      }
      submitted.set(form, submission);
      const [oldest] = submitted.keys();
      if (submitted.size > mostSubmitted && oldest) {
        submitted.delete(oldest);
      }
      request();
    };
  };
  return {
    /** The labels or fields of a form changed. */
    changed(form: HTMLFormElement) {
      if (!waits.get(form)?.submission) {
        stopWait(form);
      }
    },
    prepare,
    request,
    /** Forget what was sent for the previous page. */
    restart() {
      submitted.clear();
      sent = new WeakMap();
      for (const wait of waits.values()) {
        wait.cancel();
      }
      waits = new Map();
      generation += 1;
      request();
    },
    start() {
      if (!isStarted) {
        isStarted = true;
        void scan();
      }
    },
    submitted(form: HTMLFormElement) {
      prepare(form)?.();
    },
  };
};
export type Catalog = ReturnType<typeof formCatalog>;
