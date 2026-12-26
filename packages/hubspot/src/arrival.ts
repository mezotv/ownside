const campaign =
  /^(?:utm_.*|gclid|fbclid|msclkid|dclid|twclid|li_fat_id|ttclid|gbraid|wbraid|gad_source|gad_campaignid|hsa_(?:net|acc|cam|grp|ad|src|ver|tgt|mt|la|ol|kw)|hs_fb_(?:campaign_id|adset_id|ad_id|account_id)|ads_(?:cmpid|adid|targetid|creative))$/u;

/**
 * Count the campaign parameters of the first address that the current one has lost.
 * An invalid address gives undefined.
 */
export const countLost = (first: string, current: string) => {
  if (!URL.canParse(first)) {
    return;
  }
  const kept = new URL(current).searchParams;
  return [...new URL(first).searchParams.keys()].filter(
    (name) => campaign.test(name) && !kept.has(name)
  ).length;
};
