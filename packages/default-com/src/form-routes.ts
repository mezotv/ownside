import type { Fields } from "@ownside/core/values";

import { isSameForm, isUuid, uuidOf } from "./form-ids.js";
import { visitRoutes } from "./protocol.js";
import type { FormFilter } from "./settings.js";
import type { Wire } from "./wire.js";

const highestRoute = 2_147_483_647;
const longestId = 200;
const attribute = "data-default-form-id";

/** A form as the payloads name it. */
export interface FormName {
  id: string | undefined;
  kind: string;
}
const around = (element: Element) =>
  [
    element,
    element.parentElement,
    element.parentElement?.parentElement,
  ].flatMap((node) => {
    const id = node?.getAttribute(attribute)?.trim();
    return id ? [id] : [];
  });
/** The IDs that a page wrote on a form or on one of two elements around it. */
export const marksOf = (element: Element | undefined) =>
  element ? [...new Set(around(element))] : [];

const routeNumber = (text: string | undefined) => {
  const value = text?.trim() ?? "";
  return /^[1-9]\d{0,9}$/u.test(value) && Number(value) <= highestRoute
    ? Number(value)
    : undefined;
};
const formUuid = (text: string | undefined) => {
  const value = text?.trim() ?? "";
  return isUuid(value) ? value.toLowerCase() : undefined;
};
const tidy = (ids: readonly (string | null | undefined)[]) =>
  ids.map((id) => String(id ?? "").trim()).filter(Boolean);
const hasMatch = (left: string[], right: string[]) =>
  left.some((id) => right.some((other) => isSameForm(id, other)));

export type FilterReason =
  | "excluded"
  | "ignored"
  | "missing_embed"
  | "not_allowlisted"
  | "untrusted_origin"
  | "untrusted_source";
export interface SkippedForm {
  embedKind?: string | undefined;
  embedState?: string | undefined;
  kind?: string | undefined;
  origin?: string | undefined;
  source?: string | undefined;
}

/** Apply the page's choice of forms and the IDs under which it reports them. */
export const formRouter = (filter: () => FormFilter, wire: Wire) => {
  const isRouted = () => {
    const { pixelFormId, routedForms = [] } = filter();
    return [pixelFormId, ...routedForms.map((route) => route.pixelFormId)].some(
      formUuid
    );
  };
  const find = (marks: string[]) => {
    const { pixelFormId, routedForms = [] } = filter();
    const numbers = marks.map(routeNumber).filter((mark) => mark !== undefined);
    for (const number of numbers) {
      const route = routedForms.find(
        (item) =>
          routeNumber(item.nucleusFormId) === number &&
          formUuid(item.pixelFormId)
      );
      if (route) {
        return { id: formUuid(route.pixelFormId), number };
      }
    }
    return numbers.length > 0
      ? undefined
      : { id: formUuid(pixelFormId), number: undefined };
  };
  const refuse = (ids: readonly (string | null | undefined)[]) => {
    const { captureFormIds, excludeFormIds = [] } = filter();
    const own = tidy(ids);
    if (hasMatch(own, tidy(excludeFormIds))) {
      return "excluded";
    }
    return captureFormIds && !hasMatch(own, tidy(captureFormIds))
      ? "not_allowlisted"
      : undefined;
  };
  return {
    /** Fields that send a form to another entry of the catalog. */
    bind({ id, kind }: FormName, marks: string[]): Fields {
      const route = find(marks);
      if (!route?.id) {
        return isRouted() ? { js_route_bind_outcome: "unmapped" } : {};
      }
      const isNamed =
        id !== undefined &&
        (uuidOf(id) !== undefined ||
          (kind !== "hubspot" && formUuid(id) !== undefined));
      if (route.number === undefined && isNamed) {
        return { js_route_bind_outcome: "already_set" };
      }
      return {
        js_route: true,
        js_route_bind_outcome:
          route.number === undefined ? "page_fallback" : "bound",
        nucleus_form_id: route.number,
        pixel_form_id: route.id,
      };
    },
    /** Why the page does not want a form to be recorded. */
    refuse,
    /** Tell Default which form was left out, and why. */
    skipped(
      id: string | null | undefined,
      reason: FilterReason,
      form: SkippedForm = {}
    ) {
      wire.beacon(visitRoutes.filterSkip, {
        embed_kind: form.embedKind,
        embed_state: form.embedState,
        form_type: form.kind,
        html_form_id: (id?.trim() || "unnamed").slice(0, longestId),
        js_route: isRouted() || undefined,
        origin_host: form.origin?.trim() || undefined,
        page_host: location.hostname,
        publicKey: wire.publicKey,
        reason,
        source_kind: form.source,
      });
    },
  };
};
export type FormRouter = ReturnType<typeof formRouter>;
