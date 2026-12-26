import { pause, quietly } from "@ownside/core/async";
import {
  fieldsOf,
  isFields,
  isFlag,
  isText,
  listOf,
  textOf,
} from "@ownside/core/values";
import type { Value } from "@ownside/core/values";

export interface LeadEmail {
  aliasKeys: string[] | undefined;
  caseVariants: string[];
  corroborating: string[] | undefined;
  names: string[];
  recovery: { corroborating: string[]; names: string[] } | undefined;
}
/** A form of the catalog that belongs to the current page. */
export interface LinkedForm {
  aliasIds: string[];
  contentHash: string;
  formType: string | undefined;
  htmlFormId: string | null;
  id: string | undefined;
  leadEmail: LeadEmail | undefined;
  structureHash: string;
  trackingNames: string[] | undefined;
  /** False if the account excludes the page for this form. */
  tracksPath: boolean;
  visitorContentHash: string | undefined;
  visitorStructureHash: string | undefined;
}
type Owners = Partial<Record<string, string | null>>;
/** What Default knows about the account's forms and the current page. */
export interface KnownForms {
  aliases: string[] | undefined;
  ambiguousIds: string[];
  hashes: Partial<Record<string, string[]>>;
  ids: string[];
  isPageKnown: boolean;
  legacyForms: LinkedForm[];
  linked: LinkedForm[];
  numericOwners: Owners | undefined;
  numericPrimaryOwners: Owners | undefined;
  owners: Partial<Record<string, string>> | undefined;
  pictured: string[] | undefined;
  plainHashes: Partial<Record<string, string[]>>;
  schedulerFormIds: string[] | undefined;
  usesForeignLetters: Partial<Record<string, boolean>>;
}

const textsOf = (value: Value) => {
  const texts = listOf(value).filter(isText);
  return Array.isArray(value) && texts.length === value.length
    ? texts
    : undefined;
};
const isOptionalText = (value: Value) =>
  value === undefined || value === null || isText(value);

const parseLeadEmail = (value: Value): LeadEmail | null | undefined => {
  if (value === undefined) {
    return undefined;
  }
  const {
    caseVariants,
    corroboratingFields,
    hubspotAliasKeys,
    names: listed,
    recovery,
  } = fieldsOf(value);
  const names = textsOf(listed);
  const spare = fieldsOf(recovery);
  const spareNames = textsOf(spare.names);
  const spareFields = textsOf(spare.corroboratingFields);
  const isValid =
    names &&
    [caseVariants, corroboratingFields, hubspotAliasKeys].every(
      (item) => item === undefined || textsOf(item)
    ) &&
    (recovery === undefined || (spareNames && spareFields));
  return isValid
    ? {
        aliasKeys: textsOf(hubspotAliasKeys),
        caseVariants: textsOf(caseVariants) ?? [],
        corroborating: textsOf(corroboratingFields),
        names,
        recovery:
          spareNames && spareFields
            ? { corroborating: spareFields, names: spareNames }
            : undefined,
      }
    : null;
};
const parseForm = (value: Value): LinkedForm | null => {
  const form = fieldsOf(value);
  const { aliasIds, contentHash, htmlFormId, id, structureHash } = form;
  const leadEmail = parseLeadEmail(form.leadEmail);
  const isValid =
    isText(structureHash) &&
    isText(contentHash) &&
    (htmlFormId === null || isText(htmlFormId)) &&
    isOptionalText(form.formType) &&
    id !== null &&
    [id, form.visitorStructureHash, form.visitorContentHash].every(
      isOptionalText
    ) &&
    [aliasIds, form.trackingNames].every(
      (item) => item === undefined || textsOf(item)
    ) &&
    (form.tracksPath === undefined || isFlag(form.tracksPath)) &&
    leadEmail !== null;
  return isValid
    ? {
        aliasIds: textsOf(aliasIds) ?? [],
        contentHash,
        formType: textOf(form.formType),
        htmlFormId,
        id: textOf(id),
        leadEmail,
        structureHash,
        trackingNames: textsOf(form.trackingNames),
        tracksPath: form.tracksPath !== false,
        visitorContentHash: textOf(form.visitorContentHash),
        visitorStructureHash: textOf(form.visitorStructureHash),
      }
    : null;
};
const groupsOf = (value: Value) =>
  Object.fromEntries(
    Object.entries(fieldsOf(value)).map(([key, item]) => [
      key,
      isText(item) ? [item] : listOf(item).filter(isText),
    ])
  );
const ownersOf = (value: Value): Owners | undefined => {
  if (!isFields(value)) {
    return undefined;
  }
  const owners: Owners = {};
  for (const [key, owner] of Object.entries(value)) {
    if (owner !== null && !isText(owner)) {
      return undefined;
    }
    owners[key] = owner;
  }
  return owners;
};
const strictOwners = (value: Value) => {
  const entries = Object.entries(ownersOf(value) ?? {});
  const owned: Record<string, string> = {};
  for (const [key, owner] of entries) {
    if (!owner) {
      return;
    }
    owned[key] = owner;
  }
  return isFields(value) ? owned : undefined;
};

interface ParsedForms {
  /** How many forms had a wrong format. */
  invalid: number;
  known: KnownForms | null;
}
/** One form in a wrong format invalidates the whole answer. */
export const parseKnownForms = (value: Value): ParsedForms => {
  const known = fieldsOf(value);
  const ids = textsOf(known.ids);
  const page = fieldsOf(known.path);
  const isValid =
    isFields(known.hashes) &&
    ids &&
    (known.path === undefined || known.path === null || isFields(known.path)) &&
    (page.known === undefined || isFlag(page.known)) &&
    (page.linked === undefined || Array.isArray(page.linked));
  if (!isValid) {
    return { invalid: 0, known: null };
  }
  const forms = listOf(page.linked).map(parseForm);
  const linked = forms.filter((form) => form !== null);
  if (linked.length < forms.length) {
    return { invalid: forms.length - linked.length, known: null };
  }
  return {
    invalid: 0,
    known: {
      aliases: textsOf(known.submissionAliases),
      ambiguousIds: textsOf(known.ambiguousSubmissionIds) ?? [],
      hashes: groupsOf(known.hashes),
      ids,
      isPageKnown: page.known === true,
      legacyForms: listOf(known.legacyTechnicalForms)
        .map(parseForm)
        .filter((form) => form !== null),
      linked,
      numericOwners: ownersOf(known.marketoNumericSubmissionOwners),
      numericPrimaryOwners: ownersOf(known.marketoNumericPrimaryOwners),
      owners: strictOwners(known.submissionOwnerIds),
      pictured: textsOf(known.pictured),
      plainHashes: groupsOf(known.cosmeticStrippedHashes),
      schedulerFormIds: textsOf(known.schedulerFormIds),
      usesForeignLetters: Object.fromEntries(
        Object.entries(fieldsOf(known.catalogCosmeticsUseNonAscii)).flatMap(
          ([key, item]) => (isFlag(item) ? [[key, item]] : [])
        )
      ),
    },
  };
};

const tidy = (path: string) => path.replaceAll(/\/{2,}/gu, "/");
/** The path of a page in the format of Default's catalog. */
export const pagePath = (path: string) =>
  tidy(`/${path.replace(/[#?].*$/su, "")}`).replace(/\/+$/u, "") || "/";

/** Keep the answer about forms. It stops applying when the page changes. */
export const formKnowledge = () => {
  let known: KnownForms | null = null;
  let path: string | undefined;
  let version = 0;

  let hasSchedulers = false;
  const listeners = new Set<(known: KnownForms | null) => void>();
  let waiting = new AbortController();
  const isMoved = () =>
    path !== undefined && path !== pagePath(location.pathname);
  const current = (): KnownForms | null =>
    known && isMoved()
      ? {
          ...known,
          ambiguousIds: [],
          linked: [],
          numericOwners: undefined,
          numericPrimaryOwners: undefined,
          owners: undefined,
        }
      : known;
  return {
    answer(next: KnownForms | null, asked: number) {
      if (asked !== version) {
        return;
      }
      known = next;
      hasSchedulers ||= next?.schedulerFormIds !== undefined;

      waiting.abort();
      for (const listener of listeners) {
        listener(current());
      }
    },
    /** Wait for an answer about a page. */
    ask(pathname: string) {
      known = null;
      waiting = new AbortController();
      path = pagePath(pathname);
      version += 1;
      return version;
    },
    get current() {
      return current();
    },
    get linked() {
      return current()?.linked ?? [];
    },
    listen(listener: (known: KnownForms | null) => void) {
      listeners.add(listener);
    },
    /** The forms that open a scheduler, if this answer names them. */
    get schedulerIds() {
      if (!hasSchedulers) {
        return;
      }
      return isMoved() ? [] : (known?.schedulerFormIds ?? []);
    },
    /** Wait for the answer, but no longer than the given time. */
    async settled(signal: AbortSignal, limit: number) {
      await quietly(pause(AbortSignal.any([signal, waiting.signal]), limit));
    },
  };
};
export type FormKnowledge = ReturnType<typeof formKnowledge>;
