import type { CatalogField, FormCatalog } from "./form-fields.js";
import {
  contentText,
  hasForeignLabels,
  plainPrints,
  printOf,
} from "./form-hash.js";
import type { FormPrint } from "./form-hash.js";
import { isBare, isSameForm, similarTo, spellings } from "./form-ids.js";
import {
  fitOf,
  isAlias,
  isPrimary,
  isStamped,
  refersTo,
} from "./form-matching.js";
import type { KnownForms, LinkedForm } from "./known-forms.js";

export type CatalogReason =
  | "catalog_unavailable"
  | "content_drift"
  | "never_catalogued"
  | "page_discovery"
  | "shape_drift"
  | "unchanged"
  | "unresolved_alias";
const sent = new Set<CatalogReason>([
  "content_drift",
  "page_discovery",
  "shape_drift",
]);

type Parts = Pick<FormCatalog, "formIdentifier" | "formType">;
const isKnownId = ({ formIdentifier, formType }: Parts, known: KnownForms) => {
  const owners = known.numericPrimaryOwners ?? known.numericOwners;
  return known.ids.some((id) =>
    isPrimary(
      {
        formType: owners?.[id] === undefined ? undefined : "marketo",
        htmlFormId: id,
      },
      formIdentifier,
      formType
    )
  );
};
/** Entries that a form can stand for, the closest ones first. */
const candidatesOf = (
  linked: LinkedForm[],
  { formIdentifier: id, formType: kind }: Parts
) => {
  if (id === null) {
    return [linked.filter(({ htmlFormId }) => htmlFormId === null)];
  }
  const similar = similarTo(id, kind);
  const isSimilar = (own: string | null) =>
    own !== null && (similar?.test(own) ?? false);
  return [
    ...spellings(id, kind).flatMap((spelling) => {
      const fitting = linked.filter(
        ({ formType }) => !isBare(spelling, kind) || formType === "marketo"
      );
      return [
        fitting.filter(({ htmlFormId }) => htmlFormId === spelling),
        fitting.filter(({ aliasIds }) => aliasIds.includes(spelling)),
      ];
    }),
    linked.filter((entry) => isStamped(entry, id)),
    linked.filter(
      ({ aliasIds, htmlFormId }) =>
        isSimilar(htmlFormId) || aliasIds.some(isSimilar)
    ),
  ];
};
const chosenOf = (groups: LinkedForm[][]) =>
  groups
    .map((group) => group.filter(({ tracksPath }) => tracksPath))
    .find((group) => group.length > 0) ?? groups.flat();
const hasNewNames = (print: FormPrint, entries: LinkedForm[]) => {
  if (
    entries.length === 0 ||
    entries.some(({ trackingNames }) => !trackingNames)
  ) {
    return false;
  }
  const names = new Set(
    entries
      .flatMap(({ trackingNames }) => trackingNames ?? [])
      .map((name) => name.toLowerCase())
  );
  return print.trackingNames.some((name) => !names.has(name.toLowerCase()));
};

const compare = (
  form: Parts,
  print: FormPrint,
  known: KnownForms
): CatalogReason => {
  const { formIdentifier: id, formType: kind } = form;
  const { hashes, isPageKnown, linked } = known;
  const isKnown =
    isKnownId(form, known) || linked.some((entry) => refersTo(entry, id, kind));
  const isOnlyAlias =
    Boolean(id) && !isKnown && linked.some((entry) => isAlias(entry, id, kind));
  const own = hashes[print.structureHash];
  const stored = own ?? hashes[print.priorStructureHash];
  if (!stored) {
    if (id && isKnown) {
      return "shape_drift";
    }
    return isOnlyAlias ? "unresolved_alias" : "never_catalogued";
  }
  const judge = (): CatalogReason => {
    if (!stored.includes(own ? print.contentHash : print.priorContentHash)) {
      return "content_drift";
    }
    const entries = isKnown
      ? linked.filter((entry) => refersTo(entry, id, kind))
      : linked;
    const fitting = chosenOf(candidatesOf(entries, form)).filter((entry) =>
      fitOf(entry, print)
    );
    if (!isPageKnown || fitting.length === 0) {
      return "page_discovery";
    }
    return hasNewNames(print, fitting) ? "content_drift" : "unchanged";
  };
  const reason = judge();
  return isOnlyAlias && sent.has(reason) ? "unresolved_alias" : reason;
};

/** Older entries of the catalog contain technical fields of the form. */
const isLegacy = (
  known: KnownForms | null,
  catalog: FormCatalog,
  legacy: CatalogField[] | undefined
) => {
  if (!legacy || !known) {
    return false;
  }
  const { priorStructureHash, structureHash } = printOf(catalog.fields);
  const older = printOf(legacy);
  return (
    !known.hashes[structureHash]?.length &&
    !known.hashes[priorStructureHash]?.length &&
    known.legacyForms.some(
      (entry) =>
        (entry.structureHash === older.structureHash ||
          entry.structureHash === older.priorStructureHash ||
          entry.visitorStructureHash === older.structureHash) &&
        (catalog.formIdentifier
          ? refersTo(entry, catalog.formIdentifier, catalog.formType)
          : isSameForm(entry.htmlFormId, null))
    )
  );
};

export interface Decision {
  catalog: FormCatalog;
  isLegacy: boolean;
  isSent: boolean;
  reason: CatalogReason;
}
/** Decide whether Default's catalog needs to hear about a form. */
export const decide = (
  known: KnownForms | null,
  catalog: FormCatalog,
  legacy: CatalogField[] | undefined,
  isSubmitted: boolean
): Decision => {
  const usesLegacy = isLegacy(known, catalog, legacy);
  const chosen =
    usesLegacy && legacy ? { ...catalog, fields: legacy } : catalog;
  const found = known
    ? compare(chosen, printOf(chosen.fields), known)
    : "catalog_unavailable";
  const reason =
    isSubmitted && found === "never_catalogued" ? "page_discovery" : found;
  return {
    catalog: chosen,
    isLegacy: usesLegacy,
    isSent: sent.has(reason),
    reason,
  };
};

/** Whether a form differs only by labels that look translated. */
export const isTranslation = (
  known: KnownForms | null,
  fields: CatalogField[]
) => {
  if (!known) {
    return false;
  }
  const print = printOf(fields);
  const plain = plainPrints(fields);
  const variant = [
    {
      content: print.contentHash,
      plain: plain.own,
      structure: print.structureHash,
    },
    {
      content: print.priorContentHash,
      plain: plain.prior,
      structure: print.priorStructureHash,
    },
  ].find(({ structure }) => known.hashes[structure]?.length);
  return (
    variant !== undefined &&
    !known.hashes[variant.structure]?.includes(variant.content) &&
    known.plainHashes[variant.structure]?.includes(variant.plain) === true &&
    known.usesForeignLetters[variant.structure] === false &&
    hasForeignLabels(fields)
  );
};
/** Two catalogs with the same text need no second report. */
export const textOfCatalog = ({
  fields,
  formIdentifier,
  formType,
}: FormCatalog) =>
  JSON.stringify([formIdentifier, formType, contentText(fields)]);
