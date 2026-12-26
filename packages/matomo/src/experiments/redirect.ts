import { parameterOf } from "./targets.js";

/** Campaign parameters that a redirect can keep. */
export const campaignParameters = [
  "mtm_campaign",
  "matomo_campaign",
  "mtm_cpn",
  "pk_campaign",
  "piwik_campaign",
  "pk_cpn",
  "utm_campaign",
  "mtm_keyword",
  "matomo_kwd",
  "mtm_kwd",
  "pk_keyword",
  "piwik_kwd",
  "pk_kwd",
  "utm_term",
  "mtm_source",
  "pk_source",
  "utm_source",
  "mtm_medium",
  "pk_medium",
  "utm_medium",
  "mtm_content",
  "pk_content",
  "utm_content",
  "mtm_cid",
  "pk_cid",
  "utm_id",
  "mtm_clid",
  "mtm_group",
  "pk_group",
  "mtm_placement",
  "pk_placement",
];

const append = (url: string, text: string) =>
  `${url}${url.includes("?") ? "&" : "?"}${text}`;

export interface RedirectOptions {
  /** Keep all parameters of the page. */
  forwardAllQueryParams?: boolean;
  /** Keep campaign parameters of the page. */
  forwardUtmParams?: boolean;
}

/** Build the address of a variation that is another page. */
export const redirectUrl = (
  url: string,
  experiment: string,
  variation: string,
  options: RedirectOptions,
  names: readonly string[]
) => {
  let result = append(
    url,
    `pk_abe=${encodeURIComponent(experiment)}&pk_abv=${encodeURIComponent(variation)}`
  );
  const { search } = window.location;
  if (options.forwardAllQueryParams) {
    return search.length > 1 ? append(result, search.slice(1)) : result;
  }
  if (options.forwardUtmParams) {
    for (const name of [...names, "utm_content", "utm_id"]) {
      const value = parameterOf(search, name);
      if (value && !parameterOf(result, name)) {
        result = append(result, `${name}=${value}`);
      }
    }
  }
  return result;
};
