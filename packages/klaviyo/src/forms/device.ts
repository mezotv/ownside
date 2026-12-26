import type { Block } from "./data.js";

const phones =
  /android.+mobile|blackberry|iemobile|ip(?:hone|od)|mobile.+firefox|opera m(?:ob|in)i|windows phone/iu;

/** Klaviyo decides by the browser, not by the width of the window. */
export const isMobile = () => {
  const host: Window & { klaviyoForceMobile?: boolean } = window;
  return Boolean(host.klaviyoForceMobile) || phones.test(navigator.userAgent);
};

const matching = (device: string | undefined) =>
  !device ||
  ["ALL", "BOTH", isMobile() ? "MOBILE" : "DESKTOP"].includes(device);

export const showsOnDevice = ({ data }: Pick<Block, "data">) =>
  matching(data.deviceType ? String(data.deviceType) : undefined);
