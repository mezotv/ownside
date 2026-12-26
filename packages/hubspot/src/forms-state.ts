import { quietly } from "@ownside/core/async";
import { later } from "@ownside/core/client";
import { textOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import { checkValue, isEmail } from "./forms-check.js";
import { dialCodeOf } from "./forms-countries.js";
import { checkEmail, readEmailAnswer, subscribeAgain } from "./forms-email.js";
import type { EmailHost } from "./forms-email.js";
import { isBlank, untouched } from "./forms-field.js";
import type {
  FormEntry,
  FormProblem,
  FormTouch,
  FormValue,
} from "./forms-field.js";
import { forgetKnown, updateDependents } from "./forms-model.js";
import type { FormModel } from "./forms-model.js";

const typed = new Set(["number", "phonenumber", "text", "textarea"]);
const chosen = new Set([
  "checkbox",
  "file",
  "payment_link_radio",
  "radio",
  "select",
]);
/** Problems wait until the visitor has moved on, or has stopped typing. */
const isSettled = ({ field: { fieldType }, touch, value }: FormEntry) => {
  const { blurred, changed, focused, touched, updating } = touch;
  if (typed.has(fieldType)) {
    return (
      (!isBlank(value) && !updating) ||
      (changed && !updating) ||
      (touched && !focused)
    );
  }
  if (chosen.has(fieldType)) {
    return blurred;
  }
  return touched && (fieldType !== "date" || !focused);
};
interface EmailState {
  answer?: Fields;
  isSubscribed: boolean;
}
export interface StateHost {
  emailHost: EmailHost;
  isLive: boolean;
  model: FormModel;
  options: () => Fields;
  redraw: () => void;
  report: (name: string) => void;
}

/** The values of a form and what is wrong with them. */
export const createFormState = ({
  emailHost,
  isLive,
  model,
  options,
  redraw,
  report,
}: StateHost) => {
  const { entries, groups } = model;
  const { signal } = emailHost;
  const countries = new Map<string, string>();
  const emails = new Map<string, EmailState>();
  const settling = new Map<string, () => void>();
  let cancelCheck: (() => void) | undefined;

  const countryOf = ({ field }: FormEntry) =>
    field.useCountryCodeSelect
      ? (countries.get(field.id) ?? model.countryCode)
      : undefined;
  const codeOf = (entry: FormEntry) => dialCodeOf(countryOf(entry) ?? "");
  const useAnswer = (entry: FormEntry, answer: Fields) => {
    const email = textOf(answer.email) ?? "";
    const known = emails.get(email);
    if (String(entry.value ?? "").trim() !== email || !known) {
      return;
    }
    const { errors, infos } = readEmailAnswer(
      answer,
      entry.field,
      options(),
      known.isSubscribed
    );
    if (infos.some(({ key }) => key === "resubscribeMessage")) {
      report("RESUBSCRIBE_SHOWN");
    }
    entry.errors = [...entry.errors, ...errors];
    entry.infos = infos;
    redraw();
  };
  const askAbout = async (entry: FormEntry, email: string) => {
    const answer = await checkEmail(emailHost, entry.field, email);
    if (answer) {
      const name = textOf(answer.email) ?? "";
      emails.set(name, {
        answer,
        isSubscribed: emails.get(name)?.isSubscribed ?? false,
      });
      useAnswer(entry, answer);
    }
  };
  const checkAddress = (entry: FormEntry) => {
    const email = String(entry.value ?? "").trim();
    if (!email || !isEmail(email)) {
      return;
    }
    const answer = emails.get(email)?.answer;
    if (answer) {
      useAnswer(entry, answer);
      return;
    }
    cancelCheck?.();
    cancelCheck = later(signal, 500, () => {
      void quietly(askAbout(entry, email));
    });
  };
  const check = (entry: FormEntry) => {
    entry.infos = [];
    entry.errors = checkValue(entry.field, entry.value, codeOf(entry));
    if (entry.field.name === "email" && entry.errors.length === 0) {
      checkAddress(entry);
    }
  };
  const checkAll = () => {
    if (isLive) {
      const all = [...entries.values()];
      for (const entry of all) {
        check(entry);
      }
    }
  };
  /** Set a value. Checkbox fields add or remove one choice. */
  const set = (entry: FormEntry, value: FormValue) => {
    const before = Array.isArray(entry.value) ? entry.value : [];
    if (entry.field.fieldType === "checkbox") {
      const texts = before.map(String);
      const choice = String(value);
      entry.value = texts.includes(choice)
        ? texts.filter((text) => text !== choice)
        : [...texts, choice];
    } else {
      entry.value = value;
    }
    entry.errors = [];
    entry.infos = [];
    updateDependents(entries, entry);
    if (isLive) {
      check(entry);
    }
    redraw();
  };
  const touch = (entry: FormEntry, more: Partial<FormTouch>) => {
    entry.touch = { ...entry.touch, ...more };
    redraw();
  };
  const isGroupShown = ({ group }: FormEntry) => {
    if (!group) {
      return true;
    }
    // Without an email address in the page's address, nobody is recognized.
    return options().deactivateSmartForm && !model.hasEmail
      ? group.isDefault
      : group.isShown;
  };
  const shown = () =>
    [...entries.values()].filter(
      (entry) => entry.isShown && isGroupShown(entry)
    );
  return {
    /** Do what a note below an address offers. */
    async act(entry: FormEntry, { key, values }: FormProblem) {
      const email = values?.email ?? "";
      if (key === "emailSuggestion") {
        entry.infos = [];
        set(entry, email);
        return;
      }
      report("RESUBSCRIBE_CLICKED");
      if (await subscribeAgain(emailHost, email)) {
        report("RESUBSCRIBE_SUCESS");
        const answer = emails.get(email)?.answer;
        if (answer) {
          emails.set(email, { answer, isSubscribed: true });
          useAnswer(entry, answer);
        }
      }
    },
    blur(entry: FormEntry) {
      settling.get(entry.field.id)?.();
      touch(entry, { blurred: true, focused: false, updating: false });
    },
    change(entry: FormEntry, value: FormValue) {
      const { id } = entry.field;
      set(entry, value);
      touch(entry, { changed: true, touched: true, updating: true });
      settling.get(id)?.();
      settling.set(
        id,
        later(signal, 1000, () => touch(entry, { updating: false }))
      );
    },
    checkAll,
    chooseCountry(entry: FormEntry, country: string) {
      const code = codeOf(entry);
      const value = String(entry.value ?? "");
      const rest = value.startsWith(code) ? value.slice(code.length) : value;
      countries.set(entry.field.id, country);
      if (rest) {
        set(entry, `${dialCodeOf(country)}${rest}`);
      } else {
        redraw();
      }
    },
    countryOf,
    emailStatus() {
      const email = String(entries.get("email")?.value ?? "").trim();
      const known = emails.get(email);
      if (known?.isSubscribed) {
        return "SUCCESS";
      }
      return known?.answer?.emailShouldResubscribe ? "SHOWN" : "NOT_APPLICABLE";
    },
    focus: (entry: FormEntry) => touch(entry, { focused: true, touched: true }),
    groups: () =>
      groups.filter((group) =>
        options().deactivateSmartForm && !model.hasEmail
          ? group.isDefault
          : group.isShown
      ),
    /** Fields that keep the form from leaving. */
    invalid: () =>
      shown().filter(
        ({ errors, group }) => errors.length > 0 && (!group || !model.hasPages)
      ),
    isSettled,
    /** Start again for another visitor. */
    reset() {
      forgetKnown(model);
      const all = [...entries.values()];
      for (const entry of all) {
        entry.errors = [];
        entry.infos = [];
        entry.touch = untouched;
      }
      checkAll();
      redraw();
    },
    sent: () =>
      [...entries.values()].filter(
        (entry) => isGroupShown(entry) && (!entry.parent || entry.isShown)
      ),
    set,
    shown,
  };
};
export type FormState = ReturnType<typeof createFormState>;
