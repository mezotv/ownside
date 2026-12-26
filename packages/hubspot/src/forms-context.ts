import { fieldsOf, parseValue } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import { isBlank } from "./forms-field.js";
import type { FormEntry } from "./forms-field.js";
import type { FormModel } from "./forms-model.js";

const metaNames = [
  "embedAtTimestamp",
  "formDefinitionUpdatedAt",
  "lang",
  "legalConsentOptions",
  "embedType",
  "disableCookieSubmission",
  "clonedFromForm",
  "notifyHubSpotOwner",
  "renderRawHtml",
  "allowCookieReset",
  "isLegacyThemeAllowed",
  "createdByAppId",
  "convertedFormId",
  "inboxId",
  "url",
  "title",
  "type",
  "form_key",
  "form_name",
  "css",
  "draftState",
  "definitionS3WriteDate",
];
const optionNames = [
  "env",
  "formInstanceId",
  "notificationRecipients",
  "rawInlineMessage",
  "hsFormKey",
  "followUpEmailId",
  "followUpEmailCampaignId",
  "followUpId",
  "sfdcCampaignId",
  "goToWebinarWebinarKey",
  "webinarId",
  "webinarSource",
  "abTestId",
  "contentType",
  "hutk",
  "pageTitle",
  "pageName",
  "pageUrl",
  "pageId",
  "referrer",
  "userAgent",
  "isHubSpotCmsGeneratedPage",
];
const version = { major: "1", minor: "11712" };

const known = (values: Fields): Fields =>
  Object.fromEntries(
    Object.entries(values).filter(([, value]) => !isBlank(value))
  );
const pick = (names: readonly string[], read: (name: string) => Value) =>
  known(Object.fromEntries(names.map((name) => [name, read(name)])));

const address = /@(?:\[(?:\d{1,3}\.){3}\d{1,3}\]|(?:[a-z\d-]+\.)+[a-z]{2,})$/iu;
/** The parameters of the page. HubSpot keeps the plus signs of email addresses. */
export const readQuery = (search: string) => {
  const query = new Map<string, string>();
  for (const [name, value] of new URLSearchParams(search)) {
    const isEmail =
      name === "email" || (name.includes("email") && address.test(value));
    query.set(name, isEmail ? value.trim().replaceAll(" ", "+") : value);
  }
  const own = query.get("_hse");
  query.delete("_hse");
  if (own) {
    query.set("email", own);
  }
  return query;
};
/** Facts about the page that receives the visitor. */
export const pageFacts = (hsVars: Fields) => ({
  contentAnalyticsPageId: hsVars.analytics_page_id,
  contentPageId: hsVars.page_id,
  isHubSpotCmsGeneratedPage:
    document.querySelector('meta[name="generator"][content="HubSpot"]') !==
    null,
  pageId: hsVars.analytics_page_id || hsVars.page_id,
  pageTitle: document.title,
  pageUrl: location.href,
  referrer: document.referrer,
  urlParams: known(Object.fromEntries(readQuery(location.search))),
  userAgent: navigator.userAgent,
});
const isAlone = (view: Window) => {
  try {
    return (
      Boolean(view.location.hostname) &&
      view.location.hostname !== view.parent.location.hostname
    );
  } catch {
    return true;
  }
};
/** Moments in the life of a form, which HubSpot collects to watch its speed. */
export interface FormTimes {
  loaded: number;
  rendered: number;
  started: number;
}
interface Connected {
  connection?: { effectiveType?: string };
}
const speedOf = ({ loaded, rendered, started }: FormTimes) => {
  const { connection }: Connected & Navigator = navigator;
  return {
    connectionType: connection?.effectiveType ?? "",
    firstContentfulPaint: 0,
    largestContentfulPaint: 0,
    rumFormRenderTime: rendered ? rendered - loaded : 0,
    rumScriptExecuteTime: started,
    rumServiceResponseTime: loaded - started,
    rumTotalRenderTime: rendered,
    rumTotalRequestTime: loaded,
  };
};
const fieldFacts = (
  { entries }: FormModel,
  sent: readonly FormEntry[]
): Fields => {
  const flags = sent.filter(
    ({ field, value }) =>
      field.fieldType === "booleancheckbox" && !isBlank(value)
  );
  const dates = sent.filter(({ field }) => field.fieldType === "date");
  const smart = [...entries.values()].filter(
    ({ group, isKnown }) => group?.isSmart && isKnown
  );
  const smartFields: Fields = {};
  for (const { field, value } of smart) {
    if (!isBlank(value)) {
      // SAFETY: A visitor cannot attach files to fields that the account knows.
      smartFields[field.name] = value as Value;
    }
  }
  return {
    ...(flags.length > 0 && {
      boolCheckBoxFields: flags.map(({ field }) => field.id).join(","),
    }),
    ...(dates.length > 0 && {
      dateFields: dates.map(({ field }) => field.name).join(","),
    }),
    ...(smart.length > 0 && {
      knownSmartFields: smart.map(({ field }) => field.name),
      ...(!isBlank(smartFields) && { smartFields }),
    }),
  };
};
export interface ContextFacts {
  analytics: Fields;
  captcha: { isInvisible: boolean; status: string };
  emailStatus: string;
  instanceId: string;
  locale: string;
  model: FormModel;
  /** Fields that the visitor sees. */
  shown: readonly FormEntry[];
  options: Fields;
  page: ReturnType<typeof pageFacts>;
  sent: readonly FormEntry[];
  times: FormTimes;
  view: Window;
}
/** What HubSpot wants to know besides the answers, as the JSON of `hs_context`. */
export const createContext = ({
  analytics,
  captcha,
  emailStatus,
  instanceId,
  locale,
  model,
  options,
  page,
  sent,
  shown,
  times,
  view,
}: ContextFacts) => {
  const { contentAnalyticsPageId, contentPageId, ...own } = page;
  const visit = known(analytics);
  const chosen = {
    ...pick(optionNames, (name) => options[name]),
    ...known({ formTarget: options.target }),
    ...known(fieldsOf(options.extraSubmissionMetadata)),
  };
  return JSON.stringify({
    ...pick(metaNames, (name) => model.metaData.get(name)),
    ...known(own),
    ...visit,
    ...chosen,
    ...fieldFacts(model, sent),
    ...speedOf(times),
    allPageIds: {
      analyticsPageId: visit.pageId,
      contentAnalyticsPageId,
      contentPageId,
      embedContextPageId: chosen.pageId,
    },
    captchaStatus: captcha.status,
    correlationId: instanceId,
    emailResubscribeStatus: emailStatus,
    isInsideCrossOriginFrame: isAlone(view),
    locale,
    originalEmbedContext: options,
    recaptchaVersion: captcha.isInvisible ? "v3" : "v2",
    renderedFieldsIds: shown.map(({ field }) => field.id),
    source: `forms-embed-${version.major}.${version.minor}`,
    sourceName: "forms-embed",
    sourceVersion: `${version.major}.${version.minor}`,
    sourceVersionMajor: version.major,
    sourceVersionMinor: version.minor,
    timestamp: Date.now(),
  });
};
/** A copy that messages can carry. */
export const plainCopy = (value: Value): Fields =>
  fieldsOf(parseValue(JSON.stringify(value ?? {})));
