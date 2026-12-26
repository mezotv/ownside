import { readStorage, writeStorage } from "@ownside/core/storage";
import type { Fields } from "@ownside/core/values";
import { fieldsOf, isText, listOf, parseFields } from "@ownside/core/values";

import { seconds } from "../identity.js";
import type { VersionId } from "./data.js";

const key = "klaviyoOnsite";
const longest = 99;
type Section = "disabledForms" | "disabledTeasers" | "viewedForms";
const empty = { disabledForms: {}, disabledTeasers: {}, viewedForms: {} };

const read = () => parseFields(readStorage("localStorage", key)) ?? {};
const write = (store: Fields) =>
  writeStorage("localStorage", key, JSON.stringify(store));
const modalOf = (store: Fields) => fieldsOf(fieldsOf(store.viewedForms).modal);

const change = (
  section: Section,
  formId: string,
  update: (old: Fields) => Fields | VersionId
) => {
  const store = read();
  const modal = modalOf(store);
  const entries = fieldsOf(modal[section]);
  write({
    ...store,
    viewedForms: {
      ...fieldsOf(store.viewedForms),
      modal: {
        ...empty,
        ...modal,
        [section]: { ...entries, [formId]: update(fieldsOf(entries[formId])) },
      },
    },
  });
};

/** Klaviyo writes the empty record as soon as it has the forms. */
export const prepareHistory = () => {
  const store = read();
  if (!store.viewedForms) {
    write({ ...store, viewedForms: { modal: empty } });
  }
};

export const readSection = (section: Section) =>
  fieldsOf(modalOf(read())[section]);
export const closedForm = (formId: string) =>
  fieldsOf(readSection("disabledForms")[formId]);
export const closedTeaser = (formId: string) =>
  fieldsOf(readSection("disabledTeasers")[formId]);

export const recordVersion = (formId: string, version: VersionId) =>
  change("viewedForms", formId, () => version);

const closing = (token: string | undefined) => (old: Fields) => ({
  ...old,
  ...(token && { groupsQualificationToken: token }),
  lastCloseTime: seconds(),
});
const announce = (formId: string) =>
  window.dispatchEvent(new CustomEvent("form-closed", { detail: { formId } }));
export const recordClose = (formId: string, token?: string) => {
  change("disabledForms", formId, closing(token));
  announce(formId);
};
export const recordTeaserClose = (formId: string, token?: string) => {
  change("disabledTeasers", formId, closing(token));
  announce(formId);
};

/** Remember what the visitor finished. A teaser may then return. */
export const recordSuccess = (formId: string, action: string) => {
  change("disabledForms", formId, (old) => ({
    ...old,
    lastSubmitTime: seconds(),
    successActionTypes: [
      ...new Set([
        action,
        ...listOf(old.successActionTypes).filter((item) => isText(item)),
      ]),
    ],
  }));
  change("disabledTeasers", formId, () => ({}));
};

export const displayCount = (formId: string) =>
  listOf(fieldsOf(read().formDisplayHistory)[formId]).length;
/** Only forms with a limit keep a history. */
export const recordDisplay = (formId: string) => {
  const store = read();
  const displays = fieldsOf(store.formDisplayHistory);
  write({
    ...store,
    formDisplayHistory: {
      ...displays,
      [formId]: [...listOf(displays[formId]), seconds()].slice(-longest),
    },
  });
};
