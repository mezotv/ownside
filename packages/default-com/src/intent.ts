import { randomId } from "@ownside/core/crypto";
import {
  fieldsOf,
  isFlag,
  isNumber,
  isText,
  parseFields,
} from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import type { ConsentKeeper } from "./consent.js";
import { build, visitRoutes } from "./protocol.js";
import type { IdentifyVisitor } from "./settings.js";
import { readTab, writeTab } from "./store.js";
import type { VisitorKeeper } from "./visitor.js";
import { isGood } from "./wire.js";
import type { Wire } from "./wire.js";

const freshness = 60_000;
const answerLimit = 5000;
const identifyLimit = 10_000;
const mostPages = 50;
const mostFailures = 3;

interface Decision {
  at: number;
  isOffReported: boolean;
  isOn: boolean;
  /** Fields of Default's answer that its reports repeat. */
  reasons: Fields;
  requestId?: string;
  source: "network" | "session_storage";
}
const scopes = new Set(["all", "none", "paths"]);
const isRevision = (value: Value) =>
  isText(value) && /^[\da-f]{16}$/u.test(value);
const reasons = new Set([
  "all_scope",
  "empty_paths",
  "legacy_no_pathname",
  "lookup_error",
  "no_active_domains",
  "no_vector_workflow",
  "org_disabled",
  "page_unresolved",
  "path_disabled",
  "path_match",
  "scope_off",
]);
const readReasons = (answer: Fields): Fields => {
  const { configRevision, decisionReason, vectorScope } = answer;
  const kept: Fields = {};
  if (scopes.has(String(vectorScope))) {
    kept.vectorScope = vectorScope;
  }
  if (reasons.has(String(decisionReason))) {
    kept.decisionReason = decisionReason;
  }
  if (isRevision(configRevision)) {
    kept.configRevision = configRevision;
  }
  return kept;
};

interface IntentOptions {
  consent: ConsentKeeper;
  identify: IdentifyVisitor | undefined;
  signal: AbortSignal;
  visitor: VisitorKeeper;
  wire: Wire;
}
/** Ask Default whether to identify visitors of this page, and pass the task on. */
export const websiteIntent = ({
  consent,
  identify,
  signal,
  visitor,
  wire,
}: IntentOptions) => {
  const { publicKey } = wire;
  const pages = new Map<string, Decision>();
  const reported = new Set<string>();
  let failures = 0;
  let retryAt = 0;
  let isDone = false;
  let active: Promise<void> | undefined;

  const readPages = () => {
    const saved = parseFields(readTab("wi"));
    const entries =
      saved?.publicKey === publicKey
        ? Object.entries(fieldsOf(saved.pages))
        : [];
    return entries
      .map(([path, value]) => [path, fieldsOf(value)] as const)
      .filter(
        ([, { at, vector }]) =>
          isFlag(vector) && isNumber(at) && Date.now() - at <= freshness
      );
  };
  const writePages = (entries: (readonly [string, Fields])[]) => {
    const kept = Object.fromEntries(entries.slice(-mostPages));
    writeTab("wi", JSON.stringify({ pages: kept, publicKey }));
  };
  const state = () => (isDone ? "initialized" : "not_initialized");
  const describe = ({ at, reasons: given, source }: Decision) => ({
    ...given,
    decisionAgeMs: Math.max(0, Date.now() - at),
    decisionSource: source,
    vectorSdkState: state(),
  });
  const report = (
    path: string,
    requestId: string | undefined,
    more: Fields
  ) => {
    void wire.ask(
      visitRoutes.intentSkip,
      { build, clientRequestId: requestId, pathname: path, ...more },
      { keepalive: true }
    );
  };

  const request = async (path: string): Promise<Decision | undefined> => {
    const requestId = randomId();
    const limit = AbortSignal.timeout(answerLimit);
    const answer = await wire.ask(
      visitRoutes.intent,
      {
        build,
        clientRequestId: requestId,
        pathname: path,
        vectorSdkState: state(),
      },
      { signal: AbortSignal.any([signal, limit]) }
    );
    if (!answer || signal.aborted) {
      return undefined;
    }
    const { body, status } = answer;
    const fields = fieldsOf(body);
    if (isGood(status) && isFlag(fields.vector)) {
      return {
        at: Date.now(),
        isOffReported: true,
        isOn: fields.vector,
        reasons: readReasons(fields),
        requestId,
        source: "network",
      };
    }
    let unknownReason = "http";
    if (limit.aborted) {
      unknownReason = "timeout";
    } else if (!status) {
      unknownReason = "transport";
    } else if (isGood(status)) {
      if (body === undefined) {
        unknownReason = "unparseable";
      } else {
        unknownReason =
          fields.vector === null ? "handler_error" : "missing_vector";
      }
    }
    report(path, requestId, {
      httpStatus: unknownReason === "http" ? status : undefined,
      unknownReason,
    });
  };
  const decide = async (path: string) => {
    const known = pages.get(path);
    if (known && Date.now() - known.at <= freshness) {
      return known;
    }
    const saved = readPages().find(([page]) => page === path)?.[1];
    let decision: Decision | undefined;
    if (saved) {
      decision = {
        at: Number(saved.at),
        isOffReported: saved.offReported === true,
        isOn: saved.vector === true,
        reasons: readReasons(saved),
        source: "session_storage",
      };
    } else {
      decision = await request(path);
      if (decision) {
        const { at, isOn, reasons: given } = decision;
        writePages([
          ...readPages().filter(([page]) => page !== path),
          [path, { ...given, at, vector: isOn }],
        ]);
      }
    }
    if (decision) {
      pages.delete(path);
      pages.set(path, decision);
    }
    return decision;
  };
  /** The visitor can move on while Default answers. */
  const decideHere = async () => {
    let path = location.pathname;
    let decision = await decide(path);
    while (path !== location.pathname && !signal.aborted) {
      path = location.pathname;
      // Each page needs its own answer, in order.
      // oxlint-disable-next-line no-await-in-loop
      decision = await decide(path);
    }
    return decision;
  };
  const skip = (decision: Decision | undefined) => {
    if (!decision || decision.isOn || decision.isOffReported) {
      return;
    }
    decision.isOffReported = true;
    const path = location.pathname;
    writePages(
      readPages().map(([page, entry]) => [
        page,
        page === path ? { ...entry, offReported: true } : entry,
      ])
    );
    if (Object.keys(decision.reasons).some((key) => key !== "vectorScope")) {
      report(path, decision.requestId, {
        ...describe(decision),
        skipReason: "website_intent_off",
      });
    }
  };
  const failed = (path: string, decision: Decision, reason: string) => {
    failures += 1;
    retryAt = Date.now() + freshness;
    if (!reported.has(reason)) {
      reported.add(reason);
      if (Object.keys(decision.reasons).some((key) => key !== "vectorScope")) {
        report(path, decision.requestId, {
          ...describe(decision),
          initializationFailure: reason,
          skipReason: "vector_initialization_failed",
        });
      }
    }
  };
  const run = async () => {
    const decision = consent.state.marketing ? await decideHere() : undefined;
    if (!decision?.isOn) {
      skip(decision);
      return;
    }
    const isWaiting = failures >= mostFailures || Date.now() < retryAt;
    if (!consent.state.marketing || isDone || isWaiting || signal.aborted) {
      return;
    }
    const path = location.pathname;
    if (!identify) {
      failed(path, decision, "sdk_unavailable");
      return;
    }
    const limit = AbortSignal.timeout(identifyLimit);
    try {
      await identify(
        { anonymousId: visitor.id, publicKey },
        AbortSignal.any([signal, limit])
      );
    } catch {
      failed(path, decision, limit.aborted ? "script_timeout" : "script_error");
      return;
    }
    if (signal.aborted) {
      return;
    }
    isDone = true;
    void wire.ask(
      visitRoutes.intentIdentified,
      {
        ...describe(decision),
        build,
        clientRequestId: decision.requestId,
        pathname: location.pathname,
      },
      { keepalive: true }
    );
  };
  return () => {
    const start = async () => {
      try {
        await run();
      } finally {
        active = undefined;
      }
    };
    active ??= start();
  };
};
