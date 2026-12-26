/** Place an element that advertisement blockers hide, and see whether it is hidden. */
export const isBlockingAds = () => {
  const names = [
    "ins-ghost",
    "textads",
    "banner-ads",
    "banner_ads",
    "ad-unit",
    "ad-zone",
    "ad-space",
    "adsbox",
  ];
  const selector = `body > .${names.join(".")}`;
  let bait = document.querySelector<HTMLElement>(selector);
  if (!bait) {
    bait = document.createElement("div");
    bait.classList.add(...names);
    bait.style.cssText =
      "width:0!important;height:1px!important;position:absolute!important;left:-100vw!important;top:-100vh!important";
    document.body.append(bait);
  }
  return bait.offsetHeight <= 0;
};
