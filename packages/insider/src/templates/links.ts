import { runsCode } from "./clean-html.js";
import { find } from "./dom.js";

const inert = /javascript:void/u;

/** Whether a link has an address that goes nowhere. */
export const isEmptyAddress = (address: string) =>
  address === "" || address === "#" || inert.test(address);

export const openAddress = (address: string, inNewTab: boolean) => {
  if (!address || runsCode(address)) {
    return;
  }
  if (inNewTab) {
    window.open(address, "_blank");
  } else {
    location.href = address;
  }
};
/** Scroll to the element that a button points to. */
export const scrollToElement = (selector: string | null | undefined) => {
  const element = selector ? find(selector) : undefined;
  if (element) {
    window.scrollTo({
      behavior: "smooth",
      top: element.getBoundingClientRect().top + window.scrollY,
    });
  }
};
