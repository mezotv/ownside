import type { Value } from "@ownside/core/values";
import { fieldsOf, isText } from "@ownside/core/values";

import { readCampaign } from "./visitor-events.js";

const longest = 2048;

/** Klaviyo's landing pages say in a global whether links keep the campaign. */
const isForwarding = () => {
  const host: Window & { __klLandingPageData?: Value } = window;
  const page = host.__klLandingPageData;
  if (!page) {
    return false;
  }
  const { data } = fieldsOf(fieldsOf(page).live_version);
  return (fieldsOf(data).forwardUtmParams ?? true) === true;
};

/** Add the campaign of this page to a link. Links that get too long stay as they are. */
export const forwardCampaign = (address: string) => {
  const campaign = Object.entries(readCampaign());
  if (
    campaign.length === 0 ||
    !/^https?:\/\//iu.test(address) ||
    !URL.canParse(address) ||
    !isForwarding()
  ) {
    return address;
  }
  const url = new URL(address);
  for (const [name, value] of campaign) {
    if (isText(value)) {
      url.searchParams.set(name, value);
    }
  }
  return url.href.length > longest ? address : url.href;
};
