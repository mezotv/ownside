import { wrapMethod } from "@ownside/replay/patch";

import { recordAnimations } from "./animations.js";
import type { Baseline } from "./baseline.js";
import { recordClicks } from "./clicks.js";
import { createClock } from "./clock.js";
import { Dimension, Fault, Kind, Limit, Metric } from "./codes.js";
import {
  allowsAds,
  allowsAnalytics,
  observeGoogleConsent,
  statusFor,
  StorageSource,
} from "./consent.js";
import type { StorageStatus } from "./consent.js";
import { createTimer, isFailure, listen } from "./context.js";
import type { Context, Failure } from "./context.js";
import { createChecksums } from "./encode.js";
import type { Extractor } from "./extract.js";
import { recordFields } from "./fields.js";
import { hashText } from "./hash.js";
import { createActivity, createLayout } from "./layout.js";
import { cleanUrl, isMaskedText, mask } from "./masking.js";
import { createModules } from "./modules.js";
import { isDocument } from "./nodes.js";
import { recordPerformance } from "./performance.js";
import { recordPointers } from "./pointers.js";
import { describeProfile } from "./profile.js";
import { createRegions } from "./regions.js";
import { createRules } from "./rules.js";
import { createScheduler } from "./scheduler.js";
import type { ClaritySettings } from "./settings.js";
import { createSheets } from "./sheets.js";
import { createTally } from "./tally.js";
import { createTargets } from "./targets.js";
import { Tree } from "./tree.js";
import type { NodeRecord } from "./tree.js";
import { createUploader } from "./uploader.js";
import type { Identity, UploadHooks } from "./uploader.js";
import { recordViewport } from "./viewport.js";
import {
  readValue,
  readVisit,
  readVisitor,
  tabId,
  uploadAddress,
  writeVisit,
  writeVisitor,
} from "./visitor.js";
import type { Jar } from "./visitor.js";

const pingDelay = 60_000;
const suspendAfter = 300_000;
const slowHandler = 30;
const textLimit = 255;
const addressLimit = 2048;

export interface RunOptions {
  baseline: Baseline;
  extractor: Extractor;
  isFirst: boolean;
  jar: Jar;
  onConsent: (status: StorageStatus) => void;
  onError: (error: Failure, identity: Identity) => void;
  onGoogleConsent: () => void;
  onIdle: () => void;
  onLimit: (code: number) => void;
  /** The server accepted the first upload. */
  onReady: () => void;
  onReply: (command: string, value: string) => void;
  onUnload: () => void;
  onUpgrade: (key: string) => void;
  /** Aborts when nothing more may be sent, also after the run has ended. */
  permission: AbortSignal;
  settings: ClaritySettings;
  status: StorageStatus | undefined;
}

const isShort = (text: string | undefined): text is string =>
  text !== undefined && text === String(text) && text.length < textLimit;

/** Describe the first headings for the project's page summary. */
const describeHeadings = (tree: Tree) => {
  const read = (heading: NodeRecord) => {
    let text = "";
    let visited = 0;
    const queue = [heading];
    while (queue.length && visited < 10 && text.length < 60) {
      const [record] = queue.splice(0, 1);
      visited += 1;
      if (record?.active) {
        const { children, data, privacy } = record;
        if (data.tag === "*T") {
          const value = (data.value ?? "").slice(0, 1000);
          const hidden = value.trim() ? "•" : "";
          text += isMaskedText("*T", privacy)
            ? hidden
            : mask(value, "*T", privacy);
        }
        queue.unshift(
          ...children
            .map((id) => tree.record(id))
            .filter((child) => child !== undefined)
        );
      }
    }
    return text.slice(0, 60);
  };
  return [...document.querySelectorAll("h1,h2,h3")]
    .slice(0, 3)
    .map((node) => tree.recordOf(node))
    .filter((record) => record !== undefined)
    .filter(({ active }) => active)
    .map((record) => `${record.data.tag}:${read(record)}`)
    .join("~~");
};

/** Record one page view until it ends, is withdrawn or reaches a limit. */
export const createRun = (options: RunOptions) => {
  const { baseline, extractor, jar, settings } = options;
  const controller = new AbortController();
  const { signal } = controller;
  const clock = createClock();
  const hooks: UploadHooks = {};
  const variables = new Map<string, string[]>();
  const faults = new Set<string>();
  const pingTimer = createTimer(signal);
  let limit: number = Limit.None;
  let consentPending = true;
  let cookiesReported = false;
  let lastPing = 0;
  let { status } = options;

  const visit = readVisit(settings);
  const visitor = readVisitor(settings);
  if (settings.track && visit.full !== undefined) {
    settings.lean = !visit.full;
  }
  settings.upload = uploadAddress(settings, visit);
  const identity: Identity = {
    pageNum: visit.page,
    projectId: settings.projectId || hashText(location.host),
    sessionId: visit.id,
    userId: visitor.id,
  };
  status ??= {
    ...statusFor(settings.track, StorageSource.Implicit),
    source: visitor.consented ? StorageSource.Cookie : StorageSource.Implicit,
  };
  options.onConsent(status);
  const electron = navigator.userAgent.indexOf("Electron") > 0;
  const address = () =>
    electron ? "https://Electron" : cleanUrl(location.href, settings.drop);

  const reportLimit = (code: number) => {
    if (limit === Limit.None || code === Limit.Collection) {
      limit = code;
      if (code !== Limit.Collection) {
        options.onLimit(code);
      }
    }
  };
  const tally = createTally(clock, () => reportLimit(Limit.Collection));
  const visitNow = () => ({ id: identity.sessionId, page: identity.pageNum });
  const reportError = (error: Failure) => options.onError(error, identity);
  const uploader = createUploader({
    address: () => address().slice(0, addressLimit),
    clock,
    hooks,
    identity,
    onLimit: reportLimit,
    onStored(sequence) {
      if (sequence === 1) {
        writeVisit(jar, settings, visitNow());
        options.onReady();
      }
    },
    onTimeout: (target) =>
      reportError({ message: `Timeout : ${target}`, name: "Error" }),
    permission: options.permission,
    settings,
    signal,
    tally,
  });
  const { emit } = uploader;

  const fault: Context["fault"] = (code, severity, failure = {}) => {
    const { message = null, name = null, stack = null } = failure;
    const key = [code, name, message].join("|");
    if (!faults.has(key)) {
      faults.add(key);
      emit([clock(), Kind.Log, code, name, message, stack, severity], false);
    }
  };
  const measure = (task: () => void) => {
    const start = performance.now();
    try {
      task();
    } catch (error) {
      if (isFailure(error)) {
        reportError(error);
      }
      throw error;
    }
    const elapsed = performance.now() - start;
    tally.add(Metric.ThreadBlocked, elapsed);
    if (elapsed > slowHandler) {
      tally.count(Metric.LongTasks);
      tally.max(Metric.LongestTask, elapsed);
    }
  };
  const scheduler = createScheduler(signal, tally, ({ message, name, stack }) =>
    fault(Fault.Task, 1, { message, name, stack })
  );
  const context: Context = {
    baseline,
    clock,
    emit,
    fault,
    measure,
    scheduler,
    settings,
    signal,
    tally,
  };

  const modules = createModules(context, reportError);

  const ids = new WeakMap<Node, number>();
  const regions = createRegions(context, (node) => ids.get(node));
  const rules = createRules(context, regions);
  const tree = new Tree(settings, rules.rules, ids);
  rules.onMask((node) => tree.protect(node));
  const checksums = createChecksums(context, Kind.Checksum, hashText);
  const sheets = createSheets(context, tree);
  const activity = createActivity(clock);
  const targets = createTargets(activity, tree, regions, checksums);
  const clicks = recordClicks(context, targets);
  const fields = recordFields(context, targets);
  const pointers = recordPointers(context, targets);
  const viewport = recordViewport(context, targets, options.onUnload);

  const layout = createLayout(context, {
    activity,
    checksums,
    observeRoot(root, until) {
      viewport.observe(root, until);
      if (isDocument(root)) {
        clicks.observe(root, until);
        fields.observe(root, until);
        pointers.observe(root, until);
      }
    },
    regions,
    rules,
    sheets,
    tree,
  });

  const setVariable = (name: string, value: string | readonly string[]) => {
    if (isShort(name)) {
      const values = [value].flat();
      const known = variables.get(name) ?? [];
      variables.set(name, [...known, ...values.filter(isShort)]);
    }
  };
  const sendEvent = (name: string, value?: string) => {
    if (name && isShort(name)) {
      const fieldsToSend = value && isShort(value) ? [name, value] : [name];
      emit([clock(), Kind.Custom, ...fieldsToSend]);
    }
  };
  const sendConsent = () => {
    if (status) {
      const { source } = status;
      const allowed = [allowsAds(status), allowsAnalytics(status)].map(Number);
      emit([clock(), Kind.Consent, source, ...allowed], false);
    }
  };
  /** Report the cookies that the project lists once the visitor allows both uses. */
  const reportCookies = () => {
    if (
      !cookiesReported &&
      status &&
      allowsAds(status) &&
      allowsAnalytics(status)
    ) {
      cookiesReported = true;
      for (const name of settings.cookies) {
        const value = readValue(name);
        if (value) {
          setVariable(name, value);
        }
      }
    }
  };
  const discover = () => layout.discover(viewport.describeStart);
  const upgrade = (key: string) => {
    if (settings.lean) {
      settings.lean = false;
      options.onUpgrade(key);
      writeVisit(jar, settings, visitNow());
      settings.upgrade?.(key);
      emit([clock(), Kind.Upgrade, key]);
      if (settings.lite) {
        discover();
        sheets.patch(window);
      }
    }
  };
  const handleReply = (name: string, value: string) => {
    if (name === "END") {
      reportLimit(Limit.Server);
    } else if (name === "UPGRADE") {
      upgrade("Auto");
    } else if (name === "SNAPSHOT") {
      settings.lean = false;
    } else if (name === "HEADINGS" && !settings.lean) {
      tally.label(Dimension.Headings, describeHeadings(tree));
    } else if (name === "MODULE" && value) {
      modules.load(value);
    } else if (name === "EXTRACT" && value) {
      if (!extractor.add(value, tree)) {
        fault(Fault.Rules, 1, { name: "SyntaxError" });
      }
    } else {
      options.onReply(name, value);
    }
  };

  const ping = () => {
    const now = clock();
    const gap = now - lastPing;
    emit([now, Kind.Ping, gap]);
    if (gap < suspendAfter) {
      pingTimer.set(pingDelay, ping);
    } else {
      options.onIdle();
    }
  };
  hooks.onAttempt = (sequence, attempts, code) =>
    emit([clock(), Kind.Upload, sequence, attempts, code], false);
  hooks.measure = measure;
  hooks.onFault = (code) => fault(code, 0);
  hooks.onPlan = () => {
    lastPing = clock();
    pingTimer.set(pingDelay, ping);
  };
  hooks.onReply = (text) => {
    for (const line of text.split("\n")) {
      const split = line.indexOf(" ");
      const name = split === -1 ? line : line.slice(0, split);
      handleReply(name, split === -1 ? "" : line.slice(split + 1));
    }
  };
  hooks.prepare = (end) => {
    regions.flush();
    clicks.sendTimeline(end);
    if (variables.size) {
      emit([clock(), Kind.Variable, ...[...variables].flat()], false);
      variables.clear();
    }
    const state = baseline.take(clock);
    if (state) {
      emit(state, false);
    }
    for (const entry of [tally.dimensions(), tally.metrics()]) {
      if (entry) {
        emit(entry, false);
      }
    }
    const clusters = layout.takeClusters();
    if (clusters.length) {
      emit([clock(), Kind.Summary, Kind.Mutation, clusters.flat()], false);
    }
    if (limit !== Limit.None) {
      emit([clock(), Kind.Limit, limit], false);
    }
    try {
      const extracted = extractor.read(clock());
      if (extracted) {
        emit(extracted, false);
      }
    } catch (error) {
      fault(Fault.Selector, 1, isFailure(error) ? { name: error.name } : {});
    }
    if (consentPending) {
      consentPending = false;
      sendConsent();
      if (!settings.track) {
        options.onGoogleConsent();
      }
    }
    sheets.inspectAll();
  };

  const watchErrors = () => {
    const counts = new Map<string, number>();
    listen(context, window, "error", (event) => {
      const error: Partial<Failure> = event.error ?? event;
      const { message = "", stack } = error;
      const count = counts.get(message) ?? 0;
      counts.set(message, count + 1);
      if (count < 5 && message) {
        emit([
          clock(),
          Kind.ScriptError,
          message,
          event.lineno,
          event.colno,
          stack,
          electron
            ? "https://Electron"
            : cleanUrl(event.filename, settings.drop),
        ]);
      }
    });
  };
  const describe = () => {
    baseline.begin();
    tally.count(Metric.Tasks);
    observeGoogleConsent(() => {
      if (!signal.aborted) {
        options.onGoogleConsent();
      }
    });
    describeProfile(context, visitor, tabId(settings.track), address());
    reportCookies();
    tally.label(
      Dimension.Consent,
      String(status && allowsAnalytics(status) ? 1 : 0)
    );
    writeVisitor(jar, settings, visitor);
    if (!settings.lean) {
      settings.upgrade?.("Config");
    }
  };
  const observe = () => {
    watchErrors();
    rules.scan(document);
    if (settings.delayDom) {
      listen(context, window, "load", () => layout.patch(window));
    } else {
      layout.patch(window);
    }
    if ("customElements" in window) {
      const restore = wrapMethod(
        window.customElements,
        "define",
        (original) =>
          function define(this: CustomElementRegistry, ...args) {
            layout.nameElement(args[0]);
            original.apply(this, args);
          }
      );
      signal.addEventListener("abort", restore);
    }
    layout.measurePage();
    // The first event can reveal that the session has reached a limit.
    if (signal.aborted) {
      return;
    }
    discover();
    sheets.patch(window);
    recordAnimations(context, tree);
    viewport.start();
    recordPerformance(context, options.isFirst);
    for (const reference of settings.modules) {
      modules.load(reference);
    }
  };
  const start = () => {
    measure(describe);
    measure(observe);
  };

  return {
    clock,
    context,
    /** Stop at once. The end of the permission has cancelled the uploads. */
    discard() {
      controller.abort();
      modules.stop();
    },
    event: sendEvent,
    flush: uploader.flush,
    identity,
    /** Call back when the run ends. */
    onEnd: modules.register,
    pause() {
      sendEvent("clarity", "pause");
      scheduler.pause();
    },
    resume() {
      scheduler.resume();
      sendEvent("clarity", "resume");
    },
    set: setVariable,
    /** Apply a storage choice that lets the run continue. */
    setStatus(next: StorageStatus, changed: boolean) {
      status = next;
      if (changed) {
        if (allowsAnalytics(next)) {
          settings.track = true;
          const stored = readVisitor(settings);
          writeVisitor(jar, settings, { ...stored, id: identity.userId }, true);
          tally.label(Dimension.Tab, tabId(settings.track));
          writeVisit(jar, settings, visitNow());
        }
        reportCookies();
      }
      sendConsent();
      tally.label(Dimension.Consent, "2");
    },
    start,
    /** End the run and send its last events. */
    stop() {
      modules.stop();
      pointers.flush();
      uploader.finish();
      baseline.save(clock);
      controller.abort();
    },
    textByHash: (hash: string) => tree.textByHash(hash),
    upgrade,
  };
};
export type Run = ReturnType<typeof createRun>;
