import {
  fieldsOf,
  isFields,
  isFlag,
  isText,
  listOf,
  textOf,
} from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import type { Diagnostics } from "./diagnostics.js";
import { isBare, similarTo, spellings, uuidOf } from "./form-ids.js";
import type { FormName } from "./form-routes.js";
import { pagePath } from "./known-forms.js";
import { isFormless, isRecorded, pathOf } from "./page-rules.js";
import { build, formRoutes } from "./protocol.js";
import { isGood } from "./wire.js";
import type { Wire } from "./wire.js";

interface Alias {
  id: string;
  lastSeenAt: string | undefined;
}
/** Whether Default may record one form on a page that it leaves out otherwise. */
export interface PolicyForm {
  aliases: Alias[];
  formType: string | undefined;
  htmlFormId: string | null;
  id: string;
  isActive: boolean;
  isAllowed: boolean;
  isOnPath: boolean;
  lastSeenAt: string | undefined;
  updatedAt: string | undefined;
}
interface Policy {
  forms: PolicyForm[];
  path: string;
}
const isOptional = (value: Value) =>
  value === undefined || value === null || isText(value);
const isTextList = (value: Value) =>
  Array.isArray(value) && value.every(isText);
const isAlias = (value: Value) =>
  isText(fieldsOf(value).id) && isOptional(fieldsOf(value).lastSeenAt);

const isValid = (form: Fields) =>
  isText(form.id) &&
  (form.htmlFormId === null || isText(form.htmlFormId)) &&
  ["active", "archived", "inactive"].includes(String(form.status)) &&
  isFlag(form.captureAllowed) &&
  isFlag(form.captureAllowedOnPath) &&
  [form.formType, form.lastSeenAt, form.updatedAt].every(isOptional) &&
  (form.htmlFormIds === undefined ||
    (Array.isArray(form.htmlFormIds) && form.htmlFormIds.every(isAlias))) &&
  (form.pageScope === undefined ||
    form.pageScope === null ||
    ["allowlist", "domain"].includes(String(form.pageScope))) &&
  (form.allowedPathnames === undefined ||
    form.allowedPathnames === null ||
    isTextList(form.allowedPathnames));
const isOnPath = (form: Fields) => {
  if (!isText(form.pageScope)) {
    return form.captureAllowedOnPath === true;
  }
  const path = pathOf(location.pathname);
  return (
    form.pageScope === "domain" ||
    listOf(form.allowedPathnames).some((item) => pathOf(textOf(item)) === path)
  );
};
const parsePolicy = (value: Value): Policy | null => {
  const { forms, pathname } = fieldsOf(value);
  if (
    !isText(pathname) ||
    !Array.isArray(forms) ||
    !forms.every((form) => isFields(form) && isValid(form))
  ) {
    return null;
  }
  return {
    forms: forms.map(fieldsOf).map((form) => ({
      aliases: listOf(form.htmlFormIds)
        .map(fieldsOf)
        .map(({ id, lastSeenAt }) => ({
          id: String(id),
          lastSeenAt: textOf(lastSeenAt),
        })),
      formType: textOf(form.formType),
      htmlFormId: textOf(form.htmlFormId) ?? null,
      id: String(form.id),
      isActive: form.status === "active",
      isAllowed: form.captureAllowed === true,
      isOnPath: isOnPath(form),
      lastSeenAt: textOf(form.lastSeenAt),
      updatedAt: textOf(form.updatedAt),
    })),
    path: pathname,
  };
};

interface Candidate {
  form: PolicyForm;
  isAlias: boolean;
  isExact: boolean;
  seenAt: string | undefined;
}
const timeOf = (text: string | undefined, missing: number) => {
  const time = Date.parse(text ?? "");
  return Number.isFinite(time) ? time : missing;
};
const never = Number.NEGATIVE_INFINITY;
/** Prefer the form that was seen last. */
const byAge = (left: Candidate, right: Candidate) => {
  const seen = [left, right].map(({ seenAt }) => timeOf(seenAt, never));
  const changed = [left, right].map(({ form }) => timeOf(form.updatedAt, 0));
  const [leftSeen = never, rightSeen = never] = seen;
  const [leftChanged = 0, rightChanged = 0] = changed;
  return (
    Number(right.isExact) - Number(left.isExact) ||
    (leftSeen === rightSeen ? 0 : rightSeen - leftSeen) ||
    Number(left.isAlias) - Number(right.isAlias) ||
    rightChanged - leftChanged ||
    right.form.id.localeCompare(left.form.id)
  );
};
const newest = (candidates: Candidate[]) => candidates.toSorted(byAge)[0]?.form;
const direct = (form: PolicyForm): Candidate => ({
  form,
  isAlias: false,
  isExact: false,
  seenAt: form.lastSeenAt,
});
const aliased = (form: PolicyForm, accepts: (id: string) => boolean) =>
  form.aliases
    .filter(({ id }) => accepts(id))
    .map(({ lastSeenAt }) => ({
      form,
      isAlias: true,
      isExact: false,
      seenAt: lastSeenAt,
    }));

const findForm = (forms: PolicyForm[], id: string, kind: string) => {
  const usable = forms.filter((form) => form.isActive && form.isOnPath);
  for (const spelling of spellings(id, kind)) {
    const fitting = usable.filter(
      ({ formType }) => !isBare(spelling, kind) || formType === "marketo"
    );
    const found =
      newest(
        fitting.filter(({ htmlFormId }) => htmlFormId === spelling).map(direct)
      ) ??
      newest(
        fitting.flatMap((form) => aliased(form, (alias) => alias === spelling))
      );
    if (found) {
      return found;
    }
  }
  const uuid = uuidOf(id);
  const pattern = similarTo(id, kind);
  if (uuid || !pattern) {
    return usable.find((form) => form.id === uuid);
  }
  return newest(
    usable.flatMap((form) => [
      ...(form.htmlFormId !== null && pattern.test(form.htmlFormId)
        ? [
            {
              ...direct(form),
              isExact: form.htmlFormId.toLowerCase() === id.toLowerCase(),
            },
          ]
        : []),
      ...aliased(form, (alias) => pattern.test(alias)),
    ])
  );
};

/** Ask which forms may be recorded on a page for signing in or paying. */
export const capturePolicy = (wire: Wire, diagnostics: Diagnostics) => {
  let policy: Policy | null = null;
  let version = 0;
  const current = () =>
    policy && pagePath(policy.path) === pagePath(location.pathname)
      ? policy
      : null;
  const find = ({ id, kind }: FormName) => {
    const forms = isRecorded() || isFormless() ? [] : (current()?.forms ?? []);
    const form = id ? findForm(forms, id, kind) : undefined;
    return form?.isAllowed ? form : undefined;
  };
  const isOpen = () =>
    !isRecorded() &&
    !isFormless() &&
    current()?.forms.some((form) => form.isAllowed) === true;
  const ask = async (path: string) => {
    const pathname = pagePath(path);
    const answer = await wire.ask(
      formRoutes.knownForms,
      {
        diagnostics: {
          build,
          pathnameNormalized: pathname !== path,
          ...diagnostics.takePolicies(),
        },
        diagnosticsOnly: true,
        pathname,
        purpose: "capture_policy",
      },
      { explicit: true }
    );
    if (!answer || !isGood(answer.status)) {
      return { outcome: "failed" };
    }
    if (!isFields(answer.body)) {
      return { outcome: "malformed" };
    }
    const { capturePolicy: value } = answer.body;
    if (value === undefined || value === null) {
      return { outcome: value === null ? "failed" : "unsupported" };
    }
    const parsed = parsePolicy(value);
    return parsed ? { outcome: "", parsed } : { outcome: "malformed" };
  };
  const count = (outcome: string) => {
    diagnostics.policy(outcome);
    const isBroken = outcome === "malformed" || outcome === "failed";
    const counted = isBroken ? diagnostics.takePolicies() : undefined;
    if (counted) {
      void wire.ask(
        formRoutes.knownForms,
        {
          diagnostics: { build, pathnameNormalized: false, ...counted },
          diagnosticsOnly: true,
        },
        { explicit: true }
      );
    }
  };
  return {
    allows: (form: FormName) =>
      !isFormless() && (isRecorded() || find(form) !== undefined),
    find,
    /** Whether any form of this page may be recorded. */
    get isOpen() {
      return isOpen();
    },
    /** The only entry that uses an ID as its own. */
    ownerOf(id: string) {
      const forms = (current()?.forms ?? []).filter(
        ({ formType }) => !/^\d+$/u.test(id.trim()) || formType === "marketo"
      );
      const own = forms.filter(({ htmlFormId }) => htmlFormId === id);
      const found =
        own.length > 0
          ? own
          : forms.filter(({ aliases }) =>
              aliases.some((alias) => alias.id === id)
            );
      return found.length === 1 ? found[0]?.id : undefined;
    },
    /** Ask about the current page. Returns whether Default had to be asked. */
    async refresh(opened: () => void, failed?: () => void) {
      version += 1;
      policy = current();
      const asked = version;
      const { pathname } = location;
      const { outcome, parsed } = await ask(pathname);
      if (asked !== version || pathname !== location.pathname) {
        count("stale");
        return;
      }
      if (!parsed) {
        count(outcome);
        if (outcome === "failed") {
          failed?.();
        }
        return;
      }
      policy = parsed;
      const isAllowed = isOpen();
      count(isAllowed ? "enabled" : "denied");
      if (isAllowed) {
        opened();
      }
    },
    /** Forget answers that are still on their way. */
    skip() {
      version += 1;
      policy = current();
    },
  };
};
export type CapturePolicy = ReturnType<typeof capturePolicy>;
