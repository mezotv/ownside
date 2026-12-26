export interface ChatDevice {
  isAppleMobile: boolean;
  isMobile: boolean;
  isPhoneFromApple: boolean;
}

const phones =
  /iPhone|iPod|\biOS-universal.+Mac\b|SD4930UR|\bSilk.+Mobile\b|\bAndroid.+Mobile\b|BlackBerry|BB10|Opera Mini|\b(?:CriOS|Chrome).+Mobile|Mobile.+Firefox\b|\bokhttp\b/iu;
const largeAndroid = /Android|\bSilk/iu;
const smallAndroid = /SD4930UR|\bSilk.+Mobile\b|\bAndroid.+Mobile\b/iu;
const otherBrowsers = /Opera Mini|\b(?:CriOS|Chrome).+Mobile/iu;

/** Tell phones from tablets. The chat treats a tablet like a desktop. */
export const readDevice = (browser: Navigator = navigator): ChatDevice => {
  // Facebook and Twitter add names of other devices behind their own.
  const [untilFacebook = ""] = browser.userAgent.split("[FBAN");
  const [agent = ""] = untilFacebook.split("Twitter");
  const isPhoneFromApple = /iPhone/iu.test(agent);
  const isPad =
    !isPhoneFromApple &&
    (/iPad/iu.test(agent) ||
      (browser.platform === "MacIntel" && browser.maxTouchPoints > 1));
  const isTablet =
    isPad ||
    (largeAndroid.test(agent) && !smallAndroid.test(agent)) ||
    /\bWindows.+ARM\b/iu.test(agent);
  const isApple = isPad || /iPhone|iPod|\biOS-universal.+Mac\b/iu.test(agent);
  return {
    isAppleMobile:
      isApple && /WebKit/iu.test(agent) && !otherBrowsers.test(agent),
    isMobile: phones.test(agent) && !isTablet,
    isPhoneFromApple,
  };
};
