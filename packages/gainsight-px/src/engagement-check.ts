import { isCallable } from "@ownside/core/callable";
import type { Fields, Value } from "@ownside/core/values";
import { fieldsOf, isText, listOf, textOf } from "@ownside/core/values";

import type { Checksums } from "./checksum.js";
import { checksumFault } from "./checksum.js";
import type { CheckResult } from "./content-check.js";
import { checkMarkup, checkTarget, joined } from "./content-check.js";
import { isRedirect } from "./custom-buttons.js";
import type { Settings } from "./settings.js";
import { isSurvey, surveyMarkup } from "./survey-frame.js";
import { resolveAddress } from "./url-placeholders.js";

interface StepCheck extends CheckResult {
  stepId?: string | undefined;
}
const checkButtons = (
  { customAction }: Fields,
  settings: Settings,
  domains?: string[]
) =>
  listOf(customAction).flatMap((item) => {
    const { actionConfigs, elementId } = fieldsOf(item);
    return listOf(actionConfigs)
      .map((action) => fieldsOf(action))
      .filter((action) => isRedirect(action))
      .map(({ url }) => {
        const address = textOf(url) ?? "";
        const resolved = resolveAddress(window.location.href, address);
        return checkTarget(
          String(elementId),
          address,
          resolved,
          settings,
          domains
        );
      });
  });
const checkGuide = (
  { footer, steps }: Fields,
  settings: Settings,
  domains?: string[]
) =>
  listOf(steps).map((item, index): StepCheck => {
    const step = fieldsOf(item);
    const stepId = textOf(step.id);
    const markup = checkMarkup(
      String(step.content) + String(step.titleHtml),
      settings,
      domains
    );
    const result = settings.is("htmlSanitizationCustomButtons")
      ? joined(markup, ...checkButtons(step, settings, domains))
      : markup;
    return index === 0 && result.isValid
      ? { ...checkMarkup(textOf(footer) ?? "", settings, domains), stepId }
      : { ...result, stepId };
  });

/** Check each step of an engagement against what the page allows. */
export const checkContent = (
  content: Fields,
  settings: Settings,
  domains?: string[]
): StepCheck[] => {
  const { carouselSlideList, contentType, htmlElements, steps } = content;
  const type = String(contentType);
  if (type === "IN_APP_CAROUSEL") {
    return listOf(carouselSlideList).map((item) => {
      const { html, id } = fieldsOf(item);
      return {
        ...checkMarkup(textOf(html) ?? "", settings, domains),
        stepId: textOf(id),
      };
    });
  }
  if (type === "IN_APP_GUIDE") {
    return checkGuide(content, settings, domains);
  }
  if (isSurvey(type)) {
    return listOf(steps).map((item) => {
      const step = fieldsOf(item);
      return {
        ...checkMarkup(surveyMarkup(step), settings, domains),
        stepId: textOf(step.id),
      };
    });
  }
  const html = Array.isArray(htmlElements)
    ? listOf(htmlElements).join(",")
    : String(htmlElements ?? "");
  return [checkMarkup(html, settings, domains)];
};

/** An engagement for `validateEngagementSecurity`, with its content in each language. */
export interface CheckedEngagement {
  /** Objects, or their JSON. */
  content: (Fields | string)[];
  id: string;
}
export interface EngagementSecurity {
  checksum: { errors: string[]; valid: boolean };
  id: string;
  sanitization: {
    errors?: string[] | undefined;
    stepId?: string | undefined;
    stepIndex: number;
    valid: boolean;
  }[];
}
/** Checks engagements against the checksums and domains of an account. */
export type ValidateEngagementSecurity = (
  checksumAddress: string | null | undefined,
  domains: string[] | null | undefined,
  engagements: CheckedEngagement[],
  onChecked: (results: EngagementSecurity[]) => void
) => void;
const orderNames = new Map([["IN_APP_CAROUSEL", "sequence"]]);
const listNames = new Map([["IN_APP_CAROUSEL", "carouselSlideList"]]);
/** Checks report the steps in the order in which people see them. */
const inOrder = (content: Fields): Fields => {
  const type = String(content.contentType);
  const list = listNames.get(type) ?? "steps";
  const order = orderNames.get(type) ?? "sequenceNumber";
  return content[list]
    ? {
        ...content,
        [list]: listOf(content[list]).toSorted(
          (one, other) =>
            Number(fieldsOf(one)[order]) - Number(fieldsOf(other)[order])
        ),
      }
    : content;
};
const contentOf = (item: Fields | string): Fields => {
  const value: Value = isText(item) ? JSON.parse(item) : item;
  return fieldsOf(value);
};
export const checkEngagement = (
  { content, id }: CheckedEngagement,
  settings: Settings,
  domains: string[] | undefined,
  checksums: Checksums | undefined,
  isSummed: boolean
): EngagementSecurity => {
  const contents = content.map((item) => contentOf(item));
  const [main = {}] = contents;
  const type = String(main.contentType);
  const isSkipped = settings.list("skipChecksumForEngagementIds").includes(id);
  // Without a file, one message stands for all languages.
  const summed = checksums ? contents : contents.slice(0, 1);
  const errors =
    isSummed && !(isSkipped && checksums)
      ? summed.flatMap(
          (item) => checksumFault(id, item, checksums)?.message ?? []
        )
      : [];
  return {
    checksum: { errors, valid: errors.length === 0 },
    id,
    sanitization: checkContent(inOrder(main), settings, domains).map(
      ({ errors: faults, isEmpty, isValid, stepId }, stepIndex) => ({
        // Later steps of a guide, and steps without HTML, have no list.
        errors:
          isEmpty || (isValid && type === "IN_APP_GUIDE" && stepIndex > 0)
            ? undefined
            : faults,
        stepId,
        stepIndex,
        valid: isValid,
      })
    ),
  };
};
export const assertCheckable = (
  engagements: CheckedEngagement[],
  onChecked: (results: EngagementSecurity[]) => void
) => {
  if (!isCallable(onChecked)) {
    throw new TypeError("cannot run validation without callback function");
  }
  if (engagements.length === 0) {
    throw new TypeError("cannot run validation for empty engagement array");
  }
};
