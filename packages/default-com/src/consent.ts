import { exposeGlobal } from "@ownside/core/client";
import { isFields, isFlag, isNumber, parseFields } from "@ownside/core/values";

import type {
  ConsentSource,
  DefaultComConsent,
  DefaultComSnippet,
} from "./settings.js";
import { readSaved, readTab, writeSaved, writeTab } from "./store.js";
import type { Distribution } from "./wire.js";

export type ConsentState = Required<DefaultComConsent>;
interface SavedConsent extends ConsentState {
  /** Counts withdrawals, so that other tabs drop IDs from before one. */
  withdrawals: number;
}
const name = "consent";

const parseSaved = (text: string | null): SavedConsent | null => {
  const saved = parseFields(text);
  return saved?.v === 1 && isFlag(saved.analytics) && isFlag(saved.marketing)
    ? {
        analytics: saved.analytics,
        marketing: saved.marketing,
        withdrawals: isNumber(saved.r) ? saved.r : 0,
      }
    : null;
};

/** Read what a page passes as consent. Everything except `true` counts as a refusal. */
const accept = (consent: DefaultComConsent) => {
  const choice: DefaultComConsent = {};
  if (isFields({ ...consent })) {
    for (const purpose of ["analytics", "marketing"] as const) {
      if (consent[purpose] !== undefined) {
        choice[purpose] = consent[purpose] === true;
      }
    }
  }
  return choice;
};

/** Whether a page explicitly refuses analytics, and with it every stored ID. */
export const refusesAnalytics = (consent: DefaultComConsent | undefined) =>
  consent !== undefined && accept(consent).analytics === false;

interface ConsentEvents {
  changed: (state: ConsentState, previous: ConsentState) => void;
  /** Another tab withdrew consent and got it back. IDs in memory are out of date. */
  renewed: () => void;
}

/**
 * Keep the visitor's choice in a cookie that all tabs share. The mark of a script
 * tells whether this tab has seen the last withdrawal.
 */
export const consentKeeper = (distribution: Distribution) => {
  let events: ConsentEvents | undefined;
  let state: ConsentState = { analytics: true, marketing: true };
  let source: ConsentSource = "default";
  /** The refusal is only the state before the visitor answers. */
  let isHeld = false;
  let withdrawals: number | undefined;
  let known: string | null = "";
  const mark = `rev_${distribution}`;
  const wasMarked = readTab(mark) !== null;
  /** Note how often consent was withdrawn. Returns whether that is news. */
  const note = (count: number) => {
    const seen = readTab(mark);
    const text = String(count);
    const isNews =
      withdrawals === undefined
        ? seen !== null && seen !== text
        : withdrawals !== count;
    withdrawals = count;
    if (seen !== text) {
      writeTab(mark, text);
    }
    return isNews;
  };
  const load = () => {
    const text = readSaved(name) ?? readTab(name);
    if (text === known) {
      return;
    }
    known = text;
    const saved = parseSaved(text);
    const previous = state;
    if (saved) {
      state = { analytics: saved.analytics, marketing: saved.marketing };
      source = "stored";
      isHeld = false;
    }
    if (
      note(saved?.withdrawals ?? 0) &&
      previous.analytics &&
      state.analytics
    ) {
      events?.renewed();
    }
    events?.changed(state, previous);
  };
  /** Write a choice for all tabs, or for this tab where cookies are blocked. */
  const store = (choice: ConsentState, count: number) => {
    const text = JSON.stringify({ ...choice, r: count, v: 1 });
    known = text;
    note(count);
    const isSaved = writeSaved(name, text) && readSaved(name) === text;
    writeTab(name, isSaved ? null : text);
  };
  return {
    get fields() {
      return { consentSource: source, marketingConsent: state.marketing };
    },
    /** Begin without permission. Nothing is stored or deleted until a choice arrives. */
    hold(consent: DefaultComConsent) {
      state = { ...state, ...accept(consent) };
      source = "api";
      isHeld = true;
      if (!wasMarked) {
        writeTab(mark, null);
      }
    },
    listen(next: ConsentEvents) {
      events = next;
    },
    load,
    set(consent: DefaultComConsent, from: ConsentSource = "api") {
      load();
      const previous = state;
      state = { ...state, ...accept(consent) };
      source = from;
      if (isHeld && accept(consent).analytics === undefined) {
        // The held refusal is no answer. Saved, it would delete the IDs on the next page.
        const saved = parseSaved(known);
        if (saved) {
          store({ ...state, analytics: saved.analytics }, saved.withdrawals);
        }
        events?.changed(state, previous);
        return;
      }
      const isWithdrawal =
        (previous.analytics || isHeld) && refusesAnalytics(consent);
      const count = (withdrawals ?? 0) + Number(isWithdrawal);
      isHeld &&= !isWithdrawal && !state.analytics;
      store(state, count);
      events?.changed(state, previous);
    },
    get state() {
      load();
      return state;
    },
  };
};
export type ConsentKeeper = ReturnType<typeof consentKeeper>;

/** Leave out the permissions that the options of the client refuse. */
const withoutRefused = (
  consent: DefaultComConsent,
  options: DefaultComConsent
) => {
  const refused = accept(options);
  return Object.fromEntries(
    Object.entries(accept(consent)).filter(
      ([purpose, isGranted]) =>
        !(
          isGranted &&
          refused[purpose === "analytics" ? "analytics" : "marketing"] === false
        )
    )
  );
};

/**
 * Apply what the snippet recorded, and let the page change consent through it. A
 * permission that waited in the snippet does not override a refusal in the options.
 */
export const followSnippet = (
  snippet: DefaultComSnippet,
  apply: (consent: DefaultComConsent, source: ConsentSource) => void,
  options: DefaultComConsent = {}
) => {
  const applyWaiting = (consent: DefaultComConsent, source: ConsentSource) => {
    const choice = withoutRefused(consent, options);
    if (Object.keys(choice).length > 0) {
      apply(choice, source);
    }
  };
  if (snippet.consent && !parseSaved(readSaved(name))) {
    applyWaiting(snippet.consent, snippet.consentSource ?? "api");
  }
  const record = (
    consent: DefaultComConsent,
    source: ConsentSource,
    use = apply
  ) => {
    snippet.consent = { ...snippet.consent, ...consent };
    snippet.consentSource = source;
    use(consent, source);
  };
  for (const entry of snippet.q ?? []) {
    if (Array.isArray(entry) && entry[0] === "setConsent") {
      record(entry[1], "queued", applyWaiting);
    }
  }
  snippet.q = [];
  const other = snippet.consentSetterInstalled ? snippet.setConsent : undefined;
  const restore = [
    exposeGlobal(snippet, "setConsent", (consent) => {
      other?.(consent);
      record(consent, "api");
    }),
    exposeGlobal(snippet, "consentSetterInstalled", true),
  ];
  return () => {
    for (const undo of restore) {
      undo();
    }
  };
};
