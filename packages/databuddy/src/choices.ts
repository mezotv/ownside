import { pause } from "@ownside/core/async";
import { randomId } from "@ownside/core/crypto";
import { readStorage, writeStorage } from "@ownside/core/storage";
import {
  isFields,
  isNumber,
  isText,
  listOf,
  parseFields,
  parseValue,
  textOf,
} from "@ownside/core/values";

import { fingerprint } from "./checksums.js";
import { isPermitted } from "./permission.js";
import type { PermissionOptions } from "./permission.js";

/** Click IDs of advertising platforms, which identify a visitor. */
export const clickIds = [
  "gclid",
  "gbraid",
  "wbraid",
  "fbclid",
  "msclkid",
  "ttclid",
  "twclid",
  "li_fat_id",
];
export const clicksKey = "did_params";

const visitorKeys = [
  "did",
  "did_profile",
  clicksKey,
  "databuddy_groups",
  "did_auth_profile",
];
const sessionKeys = [
  "did_session",
  "did_session_timestamp",
  "did_session_start",
  "did_profile_sent",
  "did_auth_sent",
];
const forgottenKey = "databuddy_forgotten_clicks";
const shortKey = "db_fc";
const reportsKey = "databuddy_opt_out_unreported";
const reportLifetime = 30 * 24 * 60 * 60 * 1000;
const local = "localStorage";
type Area = "sessionStorage" | typeof local;

export interface VisitorIds {
  anonymousId?: string | undefined;
  profileId?: string | undefined;
}
interface Report extends VisitorIds {
  optedOutAt: number;
}

const shorten = (mark: string) => mark.slice(-3).padStart(3, "0");
const readShort = (): string[] =>
  (readStorage(local, shortKey) ?? "").match(/.{1,3}/gu) ?? [];

const readTexts = (area: Area, key: string) =>
  listOf(parseValue(readStorage(area, key))).filter((item) => isText(item));

const saveForgotten = (marks: string[]) => {
  const isSaved = (["localStorage", "sessionStorage"] as const).some((area) => {
    const others = readTexts(area, forgottenKey).filter(
      (mark) => !marks.includes(mark)
    );
    return (
      marks.length <= 20 &&
      writeStorage(
        area,
        forgottenKey,
        JSON.stringify([...others, ...marks].slice(-20))
      )
    );
  });
  if (isSaved) {
    return;
  }
  // Keep a short form in nearly full storage, or treat every click as forgotten.
  const short = marks.map(shorten);
  const all = [
    ...readShort().filter((mark) => !short.includes(mark)),
    ...short,
  ].slice(-10);
  if (
    readStorage(local, shortKey) === "*" ||
    marks.length > 10 ||
    !writeStorage(local, shortKey, all.join(""))
  ) {
    writeStorage(local, shortKey, "*");
  }
};

const sameVisitor = (left: VisitorIds, right: VisitorIds) =>
  left.anonymousId === right.anonymousId && left.profileId === right.profileId;
const visitorKey = ({ anonymousId, profileId }: VisitorIds) =>
  JSON.stringify([anonymousId, profileId]);

const answered = new Set([200, 400, 413]);
const isHidden = () => document.visibilityState === "hidden";

/** Wait, but continue at once when the page is hidden. */
const pauseWhileVisible = async (delay: number) => {
  if (isHidden()) {
    return;
  }
  const controller = new AbortController();
  document.addEventListener(
    "visibilitychange",
    () => {
      if (isHidden()) {
        controller.abort();
      }
    },
    { signal: controller.signal }
  );
  try {
    await pause(controller.signal, delay);
  } catch {
    // The page was hidden.
  }
  controller.abort();
};

interface ChoiceReport {
  body: { receipt: string } & VisitorIds;
  done: () => void;
  key: string;
  path: "/opt-in" | "/opt-out";
  sent: Set<string>;
  wanted: () => boolean;
}
export interface ChoiceOptions extends PermissionOptions {
  apiUrl: string;
  clientId: string;
}

/** Keep the visitor's choices, forget identifiers on request and tell Databuddy. */
export const createChoices = (options: ChoiceOptions) => {
  const { apiUrl, clientId } = options;
  const forgotten = new Set<string>();
  const optIns = new Set<string>();
  const optOuts = new Set<string>();
  const receiptKey = `databuddy_opt_out_receipt:${clientId}`;
  const receiptsKey = `databuddy_opt_in_receipts:${clientId}`;
  /** Reports that did not fit in storage. */
  let unstored: Report[] = [];
  let current: Promise<void> | undefined;
  let stopped = false;

  const saveList = (key: string, items: (Report | string)[]) =>
    writeStorage(local, key, items.length ? JSON.stringify(items) : null);
  const saveReports = (reports: Report[]) => {
    const kept = reports.slice(-5);
    unstored = saveList(reportsKey, kept) ? [] : kept;
  };
  const readReports = () => {
    const now = Date.now();
    const stored = listOf(parseValue(readStorage(local, reportsKey)))
      .filter((item) => isFields(item))
      .map(({ anonymousId, optedOutAt, profileId }): Report => ({
        anonymousId: textOf(anonymousId),
        optedOutAt: isNumber(optedOutAt) ? optedOutAt : now,
        profileId: textOf(profileId),
      }));
    const reports = [
      ...stored,
      ...unstored.filter(
        (report) => !stored.some((other) => sameVisitor(report, other))
      ),
    ];
    const valid = reports.filter(
      ({ anonymousId, optedOutAt, profileId }) =>
        (anonymousId || profileId) && now - optedOutAt < reportLifetime
    );
    if (valid.length < reports.length) {
      saveReports(valid);
    }
    return valid;
  };
  const isAllowed = () => isPermitted(options);

  const readReceipts = () => readTexts(local, receiptsKey);
  const nextOptIn = (): ChoiceReport | undefined => {
    const receipts = readReceipts();
    let receipt = receipts.find((item) => !optIns.has(item));
    if (!receipt) {
      // An earlier opt-out has to be taken back.
      const pending = readStorage(local, receiptKey);
      if (pending) {
        receipt = pending;
        if (saveList(receiptsKey, [...receipts, pending].slice(-5))) {
          writeStorage(local, receiptKey, null);
        }
      }
    }
    if (!receipt || optIns.has(receipt)) {
      return;
    }
    const key = receipt;
    return {
      body: { receipt },
      done: () => {
        saveList(
          receiptsKey,
          readReceipts().filter((item) => item !== key)
        );
      },
      key,
      path: "/opt-in",
      sent: optIns,
      wanted: () => isAllowed() && readReceipts().includes(key),
    };
  };
  const nextOptOut = (): ChoiceReport | undefined => {
    const report = readReports().find((item) => !optOuts.has(visitorKey(item)));
    if (!report) {
      return;
    }
    const { anonymousId, profileId } = report;
    const receipt = readStorage(local, receiptKey) || randomId();
    writeStorage(local, receiptKey, receipt);
    return {
      body: { anonymousId, profileId, receipt },
      done: () =>
        saveReports(readReports().filter((item) => !sameVisitor(item, report))),
      key: visitorKey(report),
      path: "/opt-out",
      sent: optOuts,
      wanted: () =>
        !isAllowed() && readReports().some((item) => sameVisitor(item, report)),
    };
  };

  const deliver = async (
    address: string,
    body: string,
    wanted: () => boolean,
    count = 1
  ): Promise<"kept" | "settled" | "superseded"> => {
    try {
      const { status } = await fetch(address, {
        body,
        credentials: "omit",
        headers: { "Content-Type": "text/plain;charset=UTF-8" },
        keepalive: true,
        method: "POST",
      });
      if (answered.has(status)) {
        return "settled";
      }
      if (status !== 429 && status < 500) {
        return "kept";
      }
    } catch {
      // Try again below.
    }
    if (count < 3) {
      await pauseWhileVisible(1000 * 4 ** (count - 1));
    }
    if (stopped || !wanted()) {
      return "superseded";
    }
    if (count < 3 && !isHidden()) {
      return deliver(address, body, wanted, count + 1);
    }
    const blob = new Blob([body], { type: "text/plain;charset=UTF-8" });
    navigator.sendBeacon?.(address, blob);
    return "kept";
  };
  /** Report the visitor's choices one at a time. */
  const report = () => {
    if (stopped || current) {
      return;
    }
    const allowed = isAllowed();
    if (allowed) {
      saveReports([]);
    }
    const next = allowed ? nextOptIn() : nextOptOut();
    if (!next) {
      return;
    }
    next.sent.add(next.key);
    const address = `${apiUrl}${next.path}?client_id=${encodeURIComponent(clientId)}`;
    const finish = async () => {
      const result = await deliver(
        address,
        JSON.stringify(next.body),
        next.wanted
      );
      current = undefined;
      if (result === "settled") {
        next.done();
      } else if (result === "superseded") {
        next.sent.delete(next.key);
      }
      report();
    };
    current = finish();
  };

  const forgetClicks = (search: URLSearchParams) => {
    const stored = parseFields(readStorage(local, clicksKey)) ?? {};
    const marks = new Set(
      [...search, ...Object.entries(stored)].flatMap(([name, value]) =>
        clickIds.includes(name) && isText(value) && value
          ? [fingerprint(name, value)]
          : []
      )
    );
    for (const mark of marks) {
      forgotten.add(mark);
    }
    return [...marks];
  };

  return {
    dispose() {
      stopped = true;
    },
    /** Keep the marks of forgotten clicks in memory only. A refusal leaves nothing in storage. */
    dropMarks() {
      for (const area of [local, "sessionStorage"] as const) {
        for (const mark of readTexts(area, forgottenKey)) {
          forgotten.add(mark);
        }
        writeStorage(area, forgottenKey, null);
      }
      writeStorage(local, shortKey, null);
    },
    /**
     * Remove the visitor from storage and never read these click IDs again. After an
     * opt-out, the IDs are kept until Databuddy has confirmed the request to delete them.
     */
    forget(search: URLSearchParams, optedOut?: VisitorIds) {
      const known: VisitorIds[] = optedOut
        ? [
            optedOut,
            {
              anonymousId: readStorage(local, "did") || undefined,
              profileId: readStorage(local, "did_profile") || undefined,
            },
          ]
        : [];
      const marks = forgetClicks(search);
      for (const key of visitorKeys) {
        writeStorage(local, key, null);
      }
      for (const key of sessionKeys) {
        writeStorage("sessionStorage", key, null);
      }
      if (marks.length) {
        saveForgotten(marks);
      }
      if (!optedOut) {
        return;
      }
      optIns.clear();
      const optedOutAt = Date.now();
      const added = known.filter(
        (ids, index) =>
          (ids.anonymousId || ids.profileId) &&
          known.findIndex((other) => sameVisitor(other, ids)) === index
      );
      if (added.length) {
        saveReports([
          ...readReports().filter(
            (item) => !added.some((ids) => sameVisitor(ids, item))
          ),
          ...added.map((ids) => ({ ...ids, optedOutAt })),
        ]);
      }
    },
    isForgotten(name: string, value: string) {
      if (!clickIds.includes(name)) {
        return false;
      }
      const mark = fingerprint(name, value);
      return (
        forgotten.has(mark) ||
        readTexts(local, forgottenKey).includes(mark) ||
        readTexts("sessionStorage", forgottenKey).includes(mark) ||
        readStorage(local, shortKey) === "*" ||
        readShort().includes(shorten(mark))
      );
    },
    report,
    async settled() {
      await current;
    },
  };
};
export type Choices = ReturnType<typeof createChoices>;
