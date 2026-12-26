import { parseFields } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import { getCookie, setCookie } from "../jar.js";
import { isFilled } from "./checks.js";
import { cookieOptions, previewCookie, qaCookie } from "./identity.js";
import { queryValue } from "./presence.js";
import type { Config } from "./settings.js";

const lifetime = 1_860_000;

const indexesIn = (values: string[]) =>
  values.flatMap((value) => {
    const [activityIndex = Number.NaN, experienceIndex = Number.NaN] = value
      .split("_")
      .map((part) => (part ? Number(part) : Number.NaN));
    if (Number.isNaN(activityIndex)) {
      return [];
    }
    return [
      {
        activityIndex,
        ...(!Number.isNaN(experienceIndex) && { experienceIndex }),
      },
    ];
  });
/** Links from Target's quality assurance show activities before they are live. */
const qaIn = (): Fields | undefined => {
  const token = queryValue("at_preview_token");
  if (!token) {
    return;
  }
  const query = new URLSearchParams(location.search);
  const trueIds = queryValue("at_preview_evaluate_as_true_audience_ids");
  const falseIds = queryValue("at_preview_evaluate_as_false_audience_ids");
  const indexes = query.getAll("at_preview_index");
  return {
    token,
    ...(queryValue("at_preview_listed_activities_only") === "true" && {
      listedActivitiesOnly: true,
    }),
    ...(trueIds && { evaluateAsTrueAudienceIds: trueIds.split("_") }),
    ...(falseIds && { evaluateAsFalseAudienceIds: falseIds.split("_") }),
    ...(indexes.some(Boolean) && { previewIndexes: indexesIn(indexes) }),
  };
};

/** Keep the modes of a preview link for the next half hour. */
export const rememberPreview = (config: Config) => {
  const expires = new Date(Date.now() + lifetime);
  const qa = qaIn();
  if (qa) {
    setCookie(qaCookie, JSON.stringify(qa), cookieOptions(config, expires));
  }
  const token = queryValue("at_preview");
  if (token) {
    // Unlike the other cookies, this one belongs to the exact host.
    setCookie(
      previewCookie,
      JSON.stringify({ token }),
      cookieOptions({ ...config, cookieDomain: "" }, expires)
    );
  }
};
const stored = (name: string) => parseFields(getCookie(name)) ?? {};
export const qaMode = () => stored(qaCookie);
export const previewMode = () => stored(previewCookie);

/** The token that asks the service to explain its decisions. */
export const traceToken = () => {
  const token = queryValue("authorization") ?? getCookie("mboxDebugTools");
  return isFilled(token) ? token : undefined;
};
