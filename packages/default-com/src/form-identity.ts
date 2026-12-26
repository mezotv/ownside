import type { CapturePolicy } from "./capture-policy.js";
import { controlsOf, idOf, wasShadowed } from "./form-dom.js";
import { fieldsOfForm, isUsable, kindOf, openControls } from "./form-fields.js";
import { printOf } from "./form-hash.js";
import type { FormPrint } from "./form-hash.js";
import {
  isBare,
  isSameForm,
  marketoId,
  marketoName,
  marketoNumber,
  parseStamp,
  pixelId,
  uuidOf,
} from "./form-ids.js";
import {
  fitOf,
  isAlias,
  isPrimary,
  isStamped,
  ownersOf,
} from "./form-matching.js";
import type { FormMatcher } from "./form-matching.js";
import type { FormKnowledge, LinkedForm } from "./known-forms.js";
import { asksForLead } from "./lead-email.js";
import { isEmailName, isTracking } from "./names.js";
import { isRecorded } from "./page-rules.js";
import type { SchedulerStyle } from "./scheduler-style.js";
import type { TreeTracker } from "./trees.js";

export interface SchedulerMatch {
  isEnabled: boolean;
  owner: string | undefined;
  /** The ID that Default's scheduler knows. */
  resolvedId: string | undefined;
}
const unmatched: SchedulerMatch = {
  isEnabled: false,
  owner: undefined,
  resolvedId: undefined,
};
const matched = (resolvedId: string, owner?: string): SchedulerMatch => ({
  isEnabled: true,
  owner,
  resolvedId,
});
export const stampOf = (form: HTMLElement) =>
  parseStamp(form.dataset.defaultFormId);

/** Whether the only form of a page can be the one that the catalog expects. */
const isPlausible = (
  form: HTMLFormElement,
  { leadEmail }: LinkedForm
): boolean => {
  const open = openControls(form);
  const names = open.map(({ name }) => name);
  if (leadEmail?.names.length && asksForLead(names, leadEmail)) {
    return true;
  }
  if (open.some(isUsable)) {
    return true;
  }
  return (
    !leadEmail &&
    (names.some(isEmailName) ||
      (!controlsOf(form).some(({ name }) => name === "redirect_to") &&
        open.some(({ name, type }) => type === "hidden" && !isTracking(name))))
  );
};
const printFor = (form: HTMLFormElement): FormPrint | undefined => {
  const fields = fieldsOfForm(form);
  return fields.length > 0 ? printOf(fields) : undefined;
};

interface IdentityOptions {
  knowledge: FormKnowledge;
  matcher: FormMatcher;
  policy: CapturePolicy;
  style: SchedulerStyle;
  trees: TreeTracker;
}
/** Decide under which ID a form is reported, and whether it opens a scheduler. */
export const formIdentity = ({
  knowledge,
  matcher,
  policy,
  style,
  trees,
}: IdentityOptions) => {
  /** A page with one form and one entry in the catalog needs no other clue. */
  const loneEntry = (form: HTMLFormElement, print: FormPrint | undefined) => {
    const [entry, ...others] = knowledge.linked;
    return entry &&
      others.length === 0 &&
      entry.tracksPath &&
      (!wasShadowed(form) || (print && fitOf(entry, print))) &&
      trees.formsOf(form.ownerDocument).length === 1 &&
      isPlausible(form, entry)
      ? entry
      : undefined;
  };
  const identify = (
    form: HTMLFormElement,
    print?: FormPrint,
    kind: string = kindOf(form)
  ) => {
    const stamp = stampOf(form);
    if (stamp) {
      return stamp;
    }
    const id = idOf(form);
    const isMarketo = marketoNumber(id) !== undefined;
    if (isMarketo && kind !== "html" && kind !== "marketo") {
      return id.trim();
    }
    if (matcher.isUnclear(id) && !matcher.knownIds().includes(id)) {
      return id;
    }
    const linked = matcher.match(form, print, kind);
    if (linked) {
      const owned = matcher.ownedId(linked);
      const found = matcher.isNamedAlias(linked, id, owned) ? id : owned;
      if (found) {
        return found;
      }
    }
    if (isBare(id, kind)) {
      return id;
    }
    if (matcher.marketoOwner(id) !== undefined) {
      return matcher.rename(id);
    }
    if (id !== "" && matcher.isListed(id)) {
      return id;
    }
    const entry = loneEntry(form, print);
    const isTaken = id !== "" && matcher.isKnownPrimary(id);
    return (entry && !isTaken && matcher.ownedId(entry)) || matcher.rename(id);
  };
  /** The ID of a submission. Reads the fields only if they can matter. */
  const submissionId = (form: HTMLFormElement, kind: string = kindOf(form)) =>
    stampOf(form) || matcher.needsNoFields(form, kind)
      ? identify(form, undefined, kind)
      : identify(form, printFor(form));

  const isScheduler = (id: string, ids: Set<string>) =>
    ids.has(id) && !knowledge.current?.ambiguousIds.includes(id);
  /** Find an ID, or another one of the same Marketo form, among schedulers. */
  const spell = (id: string, ids: Set<string>) => {
    if (isScheduler(id, ids)) {
      return id;
    }
    const known = matcher.knownIds();
    if (
      marketoNumber(id) === undefined ||
      known.includes(id) ||
      matcher.isUnclear(id)
    ) {
      return;
    }
    const name = marketoName(id);
    if (isScheduler(name, ids)) {
      return name;
    }
    if (known.includes(name)) {
      return;
    }
    const same = [...ids].filter(
      (other) => isSameForm(other, id) && isScheduler(other, ids)
    );
    const owners = ownersOf(id, [...known, ...same], knowledge.current).map(
      ({ id: other, owner }) => owner ?? other
    );
    return new Set(owners).size === 1 ? same[0] : undefined;
  };
  const isLeftOut = (id: string) => {
    const entries = knowledge.linked.filter(
      (entry) =>
        isPrimary(entry, id) || isStamped(entry, id) || isAlias(entry, id)
    );
    return entries.length > 0 && entries.every(({ tracksPath }) => !tracksPath);
  };
  /** Older answers say which entries leave out this page, not which take part. */
  const isExcluded = (owner: string | undefined, id: string) => {
    const { current, linked, schedulerIds } = knowledge;
    if (schedulerIds !== undefined || linked.length === 0) {
      return false;
    }
    const stateOf = (entryId: string | undefined) => {
      const entries = linked.filter((entry) => entryId && entry.id === entryId);
      if (entries.length === 0) {
        return "absent";
      }
      return entries.some(({ tracksPath }) => tracksPath)
        ? "allowed"
        : "excluded";
    };
    const other = current?.owners?.[id];
    const states = [stateOf(owner), stateOf(other)];
    if (states.includes("allowed")) {
      return false;
    }
    if (states[0] === "excluded") {
      return !other || other === owner || states[1] === "excluded";
    }
    if (owner) {
      return false;
    }
    return other ? states[1] === "excluded" : isLeftOut(id);
  };
  const byNumber = (text: string, ids: Set<string>) => {
    const number = text.trim();
    const owners = knowledge.current?.numericOwners;
    const owner = owners?.[number];
    if (!owners || owner === null) {
      return unmatched;
    }
    if (owner) {
      const found = [pixelId(owner), number].find(
        (id) =>
          knowledge.current?.owners?.[id] === owner && isScheduler(id, ids)
      );
      return found && !isExcluded(owner, found)
        ? matched(found, owner)
        : unmatched;
    }
    const found = spell(marketoId(number) ?? number, ids);
    return found && !isExcluded(undefined, found) ? matched(found) : unmatched;
  };
  const byEntry = (
    entry: LinkedForm | undefined,
    form: HTMLFormElement,
    ids: Set<string>
  ) => {
    if (!entry) {
      return;
    }
    const id = idOf(form);
    const owned = matcher.ownedId(entry);
    const names = matcher.isNamedAlias(entry, id, owned)
      ? [id]
      : [owned, entry.htmlFormId, id];
    const found = names.find((name) => name && isScheduler(name, ids));
    return found ? matched(found, entry.id) : undefined;
  };
  const byStamp = (id: string | undefined, ids: Set<string>) => {
    const found = id && spell(id, ids);
    const owner = uuidOf(id ?? "");
    return found && !isExcluded(owner, found)
      ? matched(found, owner)
      : undefined;
  };
  const byFields = (form: HTMLFormElement, kind: string, ids: Set<string>) => {
    if (ids.size === 0 || knowledge.linked.length === 0) {
      return;
    }
    const print = printFor(form);
    return print && byEntry(matcher.match(form, print, kind), form, ids);
  };
  const onExcludedPage = (
    form: HTMLFormElement,
    given: string | undefined,
    kind: string
  ) => {
    const id = given || stampOf(form) || idOf(form);
    const entry = policy.find({ id, kind });
    if (!entry) {
      return unmatched;
    }
    const own = pixelId(entry.id);
    if (style.formIds.includes(id) && policy.ownerOf(id) === entry.id) {
      return matched(id, entry.id);
    }
    return style.formIds.includes(own) &&
      policy.find({ id: own, kind })?.id === entry.id
      ? matched(own, entry.id)
      : unmatched;
  };
  const scheduler = (
    form: HTMLFormElement,
    given?: string,
    kind: string = kindOf(form)
  ): SchedulerMatch => {
    if (!isRecorded()) {
      return onExcludedPage(form, given, kind);
    }
    const listed = knowledge.schedulerIds;
    const ids = new Set(listed ?? style.formIds);
    const own = given || stampOf(form);
    const id = idOf(form);
    if (isBare(own ?? id, kind)) {
      return byNumber(own ?? id, ids);
    }
    const direct =
      byStamp(own, ids) ??
      byEntry(matcher.match(form, undefined, kind), form, ids);
    if (direct) {
      return direct;
    }
    const spelled = id === "" ? undefined : spell(id, ids);
    if (
      spelled &&
      (listed || (!isExcluded(undefined, spelled) && !isLeftOut(id)))
    ) {
      return matched(spelled);
    }
    return byFields(form, kind, ids) ?? unmatched;
  };
  return {
    identify,
    /** The ID to send with a submission that opens a scheduler. */
    rename(id: string, { owner, resolvedId }: SchedulerMatch) {
      const own = uuidOf(id);
      return !resolvedId || (own && own === owner) ? id : resolvedId;
    },
    scheduler,
    submissionId,
  };
};
export type FormIdentity = ReturnType<typeof formIdentity>;
