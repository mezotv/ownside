const masked = "<masked>";

const clickIds = [
  "gclid",
  "gclsrc",
  "dclid",
  "gbraid",
  "wbraid",
  "fbclid",
  "msclkid",
  "twclid",
  "li_fat_id",
  "igshid",
  "ttclid",
  "rdt_cid",
  "epik",
  "qclid",
  "sccid",
  "oppref",
  "bfcid",
  "irclid",
  "_kx",
];
const personalParameters = [...clickIds, "ScCid", "SsCid", "sscid"];
const campaignParameters = [
  "utm_source",
  "utm_medium",
  "utm_campaign",
  "utm_content",
  "utm_term",
  "gad_source",
  "mc_cid",
  ...clickIds,
];

export const withoutHash = (url: string) => url.split("#")[0] ?? url;

const decode = (text: string) => {
  try {
    return decodeURIComponent(text.replaceAll("+", " "));
  } catch {
    return text;
  }
};

export interface PrivacyOptions {
  custom_personal_data_properties?: readonly string[];
  mask_personal_data_properties?: boolean;
  /** Internal. Shortens every address before it is stored or sent. */
  clean_address?: ((url: string) => string) | undefined;
}
const hiddenNames = (options: PrivacyOptions) =>
  options.mask_personal_data_properties
    ? [
        ...personalParameters,
        ...(options.custom_personal_data_properties ?? []),
      ]
    : [];

/** Hide the values of advertising and custom parameters, and leave the rest of the URL alone. */
export const maskUrl = (address: string, options: PrivacyOptions) => {
  const url = options.clean_address?.(address) ?? address;
  const names = hiddenNames(options);
  const start = url.indexOf("?");
  const hash = url.indexOf("#");
  if (names.length === 0 || start === -1 || (hash !== -1 && hash < start)) {
    return url;
  }
  const end = hash === -1 ? url.length : hash;
  const query = url
    .slice(start + 1, end)
    .split("&")
    .map((pair) => {
      const parts = pair.split("?");
      const index = parts.findIndex((part) =>
        names.includes(decode(part.split("=")[0] ?? ""))
      );
      if (index === -1) {
        return pair;
      }
      const [name] = (parts[index] ?? "").split("=");
      return [...parts.slice(0, index), `${name}=${masked}`].join("?");
    })
    .join("&");
  return `${url.slice(0, start)}?${query}${url.slice(end)}`;
};

/** Read one query parameter without rejecting malformed escapes. */
export const queryValue = (url: string, name: string) => {
  const query = (withoutHash(url).split(/\?(?<query>.*)/su)[1] ?? "").replace(
    /^\?+/u,
    ""
  );
  const pair = query.split("&").find((item) => item.startsWith(`${name}=`));
  return pair ? decode(pair.slice(name.length + 1)) : "";
};

const aliases = new Map([["sccid", ["ScCid", "SsCid"]]]);
const readCampaign = (url: string, custom: readonly string[] = []) =>
  Object.fromEntries(
    [...campaignParameters, ...custom].map((name) => [
      name,
      [name, ...(aliases.get(name) ?? [])]
        .map((item) => queryValue(url, item))
        .find(Boolean) ?? null,
    ])
  );

/** Campaign and click parameters of the current page. Missing parameters are null. */
export const campaignOf = (
  url: string,
  options: PrivacyOptions & { custom_campaign_params?: readonly string[] },
  cookie: (name: string) => string | undefined
) => ({
  ...readCampaign(maskUrl(url, options), options.custom_campaign_params),
  ...(cookie("li_fat_id") && { li_fat_id: cookie("li_fat_id") }),
});

const searchEngines: [name: string, pattern: RegExp][] = [
  [
    "google",
    /^https?:\/\/(?:[^/?#]*\.)?google\.(?:[a-z]{2,3}|co\.[a-z]{2}|com\.[a-z]{2})(?:[/?#:]|$)/iu,
  ],
  ["bing", /^https?:\/\/(?:[^/?#]*\.)?bing\.com(?:[/?#:]|$)/iu],
  ["yahoo", /^https?:\/\/(?:[^/?#]*\.)?yahoo\.com(?:[/?#:]|$)/iu],
  ["duckduckgo", /^https?:\/\/(?:[^/?#]*\.)?duckduckgo\.com(?:[/?#:]|$)/iu],
];
export const searchOf = (referrer: string) => {
  const engine = searchEngines.find(([, pattern]) => pattern.test(referrer));
  if (!engine) {
    return {};
  }
  const keyword = queryValue(referrer, engine[0] === "yahoo" ? "p" : "q");
  return keyword
    ? { $search_engine: engine[0], ph_keyword: keyword }
    : { $search_engine: engine[0] };
};

export const direct = "$direct";
export const parseUrl = (url: string) =>
  URL.parse(url, document.baseURI) ?? undefined;
export const referringDomain = (referrer: string) =>
  referrer === direct ? direct : (parseUrl(referrer)?.host ?? direct);

export interface FirstTouch {
  /** Referrer */
  r: string;
  /** Landing page */
  u?: string;
}
export const maskReferrer = (options: PrivacyOptions) =>
  options.clean_address?.(document.referrer) ?? document.referrer;

export const firstTouch = (
  options: PrivacyOptions & { disable_capture_url_hashes?: boolean }
): FirstTouch => {
  const page = options.disable_capture_url_hashes
    ? withoutHash(location.href)
    : location.href;
  return {
    r: (maskReferrer(options) || direct).slice(0, 1000),
    u: maskUrl(page.slice(0, 1000), options),
  };
};

/** Expand the landing page and referrer into event properties. */
export const describeTouch = (
  { r: referrer, u: landing }: FirstTouch,
  options: PrivacyOptions & { disable_capture_url_hashes?: boolean }
) => {
  const page = landing
    ? maskUrl(
        options.disable_capture_url_hashes ? withoutHash(landing) : landing,
        options
      )
    : undefined;
  const parsed = page ? parseUrl(page) : undefined;
  return {
    $referrer: referrer,
    $referring_domain: referringDomain(referrer),
    ...(page && {
      $current_url: page,
      $host: parsed?.host,
      $pathname: parsed?.pathname,
      ...readCampaign(page),
    }),
    ...searchOf(referrer),
  };
};

const encodedSize = (text: string) =>
  encodeURIComponent(JSON.stringify(text).slice(1, -1)).length;
/** Shorten text so that it fits in a cookie after encoding. */
export const fitCookie = (text: string, limit = 1000) => {
  if (text.length <= limit && encodedSize(text) <= limit) {
    return text;
  }
  let result = "";
  let size = 0;
  for (const character of text) {
    size += encodedSize(character);
    if (size > limit) {
      break;
    }
    result += character;
  }
  return result;
};
