import type { Diagnostics } from "./diagnostics.js";
import { idOf } from "./form-dom.js";
import { kindOf, legacyFields } from "./form-fields.js";
import type { FormPrint } from "./form-hash.js";
import { printOf } from "./form-hash.js";
import {
  canonicalId,
  isBare,
  isPixelId,
  isSameForm,
  marketoName,
  marketoNumber,
  pixelId,
  spellings,
  uuidOf,
} from "./form-ids.js";
import type { FormKnowledge, KnownForms, LinkedForm } from "./known-forms.js";

type Kind = string | undefined;
/** How a form's fields fit an entry of the catalog. */
export const fitOf = (linked: LinkedForm, print: FormPrint) => {
  const { contentHash, structureHash } = print;
  const isVisitor =
    linked.visitorStructureHash === structureHash &&
    linked.visitorContentHash === contentHash;
  const isOwn =
    linked.structureHash === structureHash &&
    linked.contentHash === contentHash;
  if (isVisitor || isOwn) {
    return "visitor";
  }
  return linked.structureHash === print.priorStructureHash &&
    linked.contentHash === print.priorContentHash
    ? "prior"
    : undefined;
};
const isEntry = (
  own: string | null,
  id: string | null,
  kind: Kind,
  entryKind: Kind
) =>
  id === null || !isBare(id, kind)
    ? isSameForm(own, id)
    : spellings(id, kind).some(
        (spelling) =>
          isSameForm(own, spelling) &&
          (!isBare(spelling, kind) || entryKind === "marketo")
      );
/** Whether an entry was made from the form with this ID. */
export const isPrimary = (
  { formType, htmlFormId }: Pick<LinkedForm, "formType" | "htmlFormId">,
  id: string | null,
  kind?: Kind
) =>
  isEntry(htmlFormId, id, kind, formType) ||
  (id !== null &&
    formType === "marketo" &&
    htmlFormId !== null &&
    marketoNumber(canonicalId(id, kind)) === htmlFormId);
export const isAlias = (
  { aliasIds, formType }: LinkedForm,
  id: string | null,
  kind?: Kind
) =>
  id !== null && aliasIds.some((alias) => isEntry(alias, id, kind, formType));
export const isStamped = ({ id: own }: LinkedForm, id: string | null) =>
  id !== null && own !== undefined && uuidOf(id) === own;
/** Whether an ID stands for an entry of the catalog. */
export const refersTo = (linked: LinkedForm, id: string | null, kind?: Kind) =>
  isPrimary(linked, id, kind) ||
  isStamped(linked, id) ||
  (id !== null && isPixelId(id) && isAlias(linked, id, kind));

const namesOf = ({ trackingNames = [] }: LinkedForm) =>
  trackingNames.map((name) => name.toLowerCase());
const joined = (linked: LinkedForm) => namesOf(linked).toSorted().join("\0");
/** Forms that differ only in hidden fields for campaigns. */
const findFork = (
  linked: LinkedForm[],
  print: FormPrint,
  legacy: FormPrint | undefined
) => {
  const isOlder = (form: LinkedForm) =>
    legacy && fitOf(form, legacy) && !fitOf(form, print);
  if (linked.some(isOlder)) {
    return;
  }
  const all = linked.filter((form) => fitOf(form, print));
  const tracked = all.filter(({ tracksPath }) => tracksPath);
  if (
    tracked.length === 0 ||
    tracked.some(({ trackingNames }) => !trackingNames)
  ) {
    return;
  }
  const own = print.trackingNames.map((name) => name.toLowerCase());
  const covering = tracked.filter((form) => {
    const names = namesOf(form);
    return own.every((name) => names.includes(name));
  });
  const isVaried = new Set(tracked.map(joined)).size > 1;
  const choice = isVaried && covering.length > 0 ? covering : tracked;
  const [best] = choice.toSorted(
    (left, right) =>
      namesOf(right).length - namesOf(left).length ||
      (left.id ?? "").localeCompare(right.id ?? "")
  );
  const fitting = best
    ? choice.filter((form) => joined(form) === joined(best))
    : [];
  const [found] = fitting;
  const isShared = all.some(
    (form) =>
      !form.tracksPath &&
      form.trackingNames &&
      found &&
      joined(form) === joined(found)
  );
  return fitting.length === 1 && !isShared ? found : undefined;
};

/** Whether two IDs are equal, or name the same Marketo form by a number. */
export const isMarketoTwin = (left: string, right: string) =>
  left === right ||
  (marketoNumber(left) !== undefined &&
    marketoNumber(left) === marketoNumber(right));
/** The owners of all IDs that name the same Marketo form. */
export const ownersOf = (
  id: string,
  ids: string[],
  known: KnownForms | null
) => {
  const found: { id: string; owner: string | null | undefined }[] = [
    ...new Set(ids),
  ]
    .filter((other) => isMarketoTwin(other, id))
    .map((other) => ({ id: other, owner: known?.owners?.[other] }));
  const number = marketoNumber(canonicalId(id, "marketo"));
  const primaries = known?.numericPrimaryOwners;
  if (number && known) {
    const isTaken = known.numericOwners?.[number] !== undefined;
    const owner = primaries ? primaries[number] : null;
    if (owner !== undefined && (primaries || isTaken)) {
      found.push({ id: number, owner });
    }
  }
  return found;
};

/** Find the entry of Default's catalog that describes a form. */
export const formMatcher = (
  knowledge: FormKnowledge,
  diagnostics: Diagnostics
) => {
  const knownIds = () => {
    const known = knowledge.current;
    if (!known) {
      return [];
    }
    return known.owners
      ? [...Object.keys(known.owners), ...known.ambiguousIds]
      : [...known.ids, ...(known.aliases ?? [])];
  };
  const tracked = () => knowledge.linked.filter(({ tracksPath }) => tracksPath);
  /** Without a list of aliases, numbered IDs could mean several forms. */
  const isUnclear = (id: string) =>
    marketoNumber(id) !== undefined && !knowledge.current?.aliases;
  /** The owner of a Marketo form, `null` if it is unclear, or no opinion. */
  const marketoOwner = (id: string): string | null | undefined => {
    if (marketoNumber(id) === undefined) {
      return undefined;
    }
    const known = knowledge.current;
    if (!known || isUnclear(id)) {
      return null;
    }
    const ids = knownIds();
    const same = ids.filter((other) => isSameForm(other, id));
    if (!known.owners) {
      if (same.some((other) => known.ambiguousIds.includes(other))) {
        return null;
      }
      const isKnown = spellings(id, "marketo").some((item) =>
        ids.includes(item)
      );
      return !isKnown && same.length > 1 ? null : undefined;
    }
    const spelling = spellings(id, "marketo").find((item) =>
      ids.includes(item)
    );
    if (spelling) {
      return known.owners[spelling] ?? null;
    }
    const owners = ownersOf(id, ids, known).map(({ owner }) => owner);
    if (owners.length === 0) {
      return undefined;
    }
    const [first] = owners;
    return first && owners.every((owner) => owner === first) ? first : null;
  };
  const isListed = (id: string) => {
    const known = knowledge.current;
    return Boolean(known?.ids.includes(id) || known?.aliases?.includes(id));
  };
  const isKnownPrimary = (id: string) =>
    knownIds().some((other) =>
      isPrimary({ formType: undefined, htmlFormId: other }, id)
    );
  /** Entries with one of the ID's spellings, or else with a similar ID. */
  const entriesOf = (linked: LinkedForm[], id: string) => {
    const ids = knownIds();
    for (const spelling of spellings(id)) {
      const exact = linked.filter(({ htmlFormId }) => htmlFormId === spelling);
      if (exact.length > 0 || ids.includes(spelling)) {
        return exact;
      }
    }
    return linked.filter((form) => isPrimary(form, id));
  };
  /** Search by ID. `null` means that fields must not decide either. */
  const byId = (id: string): LinkedForm | null | undefined => {
    const linked = tracked();
    const known = knowledge.current;
    const isAmbiguous = known?.ambiguousIds.includes(id) ?? false;
    const owner = isAmbiguous ? undefined : known?.owners?.[id];
    if (owner !== undefined) {
      return linked.find((form) => form.id === owner) ?? null;
    }
    const entries = entriesOf(linked, id);
    if (entries.length === 1) {
      return entries[0];
    }
    if (entries.length > 1 || isAmbiguous || isKnownPrimary(id)) {
      return null;
    }
    const aliases = linked.filter((form) => isAlias(form, id));
    if (aliases.length === 1) {
      return aliases[0];
    }
    return aliases.length > 1 || isListed(id) ? null : undefined;
  };
  const byFields = (form: HTMLFormElement, print: FormPrint) => {
    const older = legacyFields(form);
    const legacy = older && printOf(older);
    const prints = legacy ? [print, legacy] : [print];
    const fitting = knowledge.linked.filter((linked) =>
      prints.some((item) => fitOf(linked, item))
    );
    const [found] = fitting;
    if (fitting.length === 1 && found?.tracksPath) {
      const fit = prints.map((item) => fitOf(found, item)).find(Boolean);
      if (fit) {
        diagnostics.matched(fit);
      }
      return found;
    }
    const fork = findFork(knowledge.linked, print, legacy);
    if (fork) {
      diagnostics.matched("fork");
    }
    return fork;
  };
  const match = (
    form: HTMLFormElement,
    print: FormPrint | undefined,
    kind: string = kindOf(form)
  ): LinkedForm | undefined => {
    const linked = tracked();
    const id = idOf(form);
    const isForeign = kind !== "html" && kind !== "marketo";
    if (linked.length === 0 || (isForeign && marketoNumber(id))) {
      return;
    }
    if (isBare(id, kind)) {
      const owner = knowledge.current?.numericOwners?.[id.trim()];
      return linked.find((item) => owner && item.id === owner);
    }
    const owner = marketoOwner(id);
    if (owner !== undefined) {
      return linked.find((item) => owner !== null && item.id === owner);
    }
    if (isUnclear(id) && !knownIds().includes(id)) {
      return;
    }
    const found = id === "" ? undefined : byId(id);
    if (found === undefined && print) {
      return byFields(form, print);
    }
    return found ?? undefined;
  };
  /** The ID under which Default files the submissions of an entry. */
  const ownedId = ({ htmlFormId, id }: LinkedForm) => {
    if (!id) {
      return null;
    }
    const own = pixelId(id);
    const known = knowledge.current;
    if (known?.owners) {
      return known.owners[own] === id ? own : htmlFormId;
    }
    return known?.ids.includes(own) && htmlFormId !== own ? htmlFormId : own;
  };
  return {
    isKnownPrimary,
    isListed,
    /** Whether the form keeps its ID, because the entry names it as an alias. */
    isNamedAlias(linked: LinkedForm, id: string, owned: string | null) {
      return (
        id !== "" &&
        linked.id !== undefined &&
        isAlias(linked, id) &&
        !isSameForm(linked.htmlFormId, id) &&
        owned !== pixelId(linked.id)
      );
    },
    isUnclear,
    knownIds,
    marketoOwner,
    match,
    /** Whether the ID alone is enough to find the form. */
    needsNoFields(form: HTMLFormElement, kind: string) {
      const id = idOf(form);
      return (
        isBare(id, kind) ||
        knowledge.linked.length === 0 ||
        marketoOwner(id) !== undefined ||
        (id !== "" &&
          (entriesOf(knowledge.linked, id).length > 0 ||
            isKnownPrimary(id) ||
            knowledge.linked.some((linked) => isAlias(linked, id))))
      );
    },
    ownedId,
    /** One spelling for IDs that Default does not know. */
    rename: (id: string) =>
      knownIds().includes(id) || isUnclear(id) ? id : marketoName(id),
    tracked,
  };
};
export type FormMatcher = ReturnType<typeof formMatcher>;
