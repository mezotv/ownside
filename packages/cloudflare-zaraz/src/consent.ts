import { readCookie, writeCookie } from "@ownside/core/cookies";
import { isFlag, parseFields } from "@ownside/core/values";

export interface Purpose {
  description?: string;
  name: string;
  order?: number;
}
export type PurposeChoices = Record<string, boolean>;

/** The consent settings of the Zaraz dashboard. */
export interface ConsentManagerOptions {
  /** Defaults to "cf_consent". */
  cookieName?: string;
  /** Show or hide your own consent dialog when `modal` changes. */
  onModal?: (visible: boolean) => void;
  /** The configured purposes, by ID. */
  purposes: Record<string, Purpose>;
}

const lifetime = 365 * 24 * 60 * 60;

/** The documented `zaraz.consent` object. Choices live in a cookie that Zaraz reads on the server. */
export const consentManager = (
  { cookieName = "cf_consent", onModal, purposes }: ConsentManagerOptions,
  sendQueued: () => void
) => {
  const ids = Object.keys(purposes);
  const known = (choices: PurposeChoices) =>
    Object.entries(choices).filter(([id]) => ids.includes(id));
  const everyPurpose = (value: boolean): PurposeChoices =>
    Object.fromEntries(ids.map((id) => [id, value]));
  const readChoices = (): PurposeChoices => {
    const stored = parseFields(readCookie(cookieName)) ?? {};
    return Object.fromEntries(
      Object.entries(stored).flatMap(([id, value]) =>
        ids.includes(id) && isFlag(value) ? [[id, value]] : []
      )
    );
  };
  let checkboxes = { ...everyPurpose(false), ...readChoices() };
  let queued = ids.some((id) => !readChoices()[id]);
  let visible = false;
  const set = (choices: PurposeChoices) => {
    const next = { ...readChoices(), ...Object.fromEntries(known(choices)) };
    const value = encodeURIComponent(JSON.stringify(next));
    writeCookie(cookieName, value, `path=/; max-age=${lifetime}; samesite=lax`);
    checkboxes = { ...checkboxes, ...next };
    document.dispatchEvent(new Event("zarazConsentChoicesUpdated"));
  };
  return {
    APIReady: true,
    get: (id: string) =>
      ids.includes(id) ? (readChoices()[id] ?? false) : undefined,
    getAll: () => ({ ...everyPurpose(false), ...readChoices() }),
    getAllCheckboxes: () => ({ ...checkboxes }),
    get modal() {
      return visible;
    },
    set modal(next: boolean) {
      if (next !== visible) {
        visible = next;
        onModal?.(next);
      }
    },
    purposes: structuredClone(purposes),
    /** Send the page view that tools without consent have missed. */
    sendQueuedEvents() {
      if (queued) {
        queued = false;
        sendQueued();
      }
    },
    set,
    setAll: (granted: boolean) => set(everyPurpose(granted)),
    setAllCheckboxes(checked: boolean) {
      checkboxes = everyPurpose(checked);
    },
    setCheckboxes(choices: PurposeChoices) {
      checkboxes = { ...checkboxes, ...Object.fromEntries(known(choices)) };
    },
  };
};
export type ConsentManager = ReturnType<typeof consentManager>;
