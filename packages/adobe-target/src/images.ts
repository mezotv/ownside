import { isWebAddress } from "./addresses.js";

const body = async (signal: AbortSignal) => {
  if (document.body) {
    return document.body;
  }
  const { promise, resolve } = Promise.withResolvers<HTMLElement>();
  document.addEventListener("DOMContentLoaded", () => resolve(document.body), {
    once: true,
    signal,
  });
  return await promise;
};

/** Request partner images, some of them without telling the partner the page. */
export const createImages = (signal: AbortSignal) => {
  let frame: HTMLIFrameElement | undefined;
  const hidden = async () => {
    const parent = await body(signal);
    if (!frame && !signal.aborted) {
      frame = document.createElement("iframe");
      frame.name = "Adobe Alloy";
      Object.assign(frame.style, { display: "none", height: "0", width: "0" });
      parent.append(frame);
      signal.addEventListener("abort", () => frame?.remove(), { once: true });
    }
    return frame?.contentDocument ?? document;
  };
  return async (url: string, hideReferrer: boolean) => {
    if (!isWebAddress(url)) {
      return false;
    }
    const owner = hideReferrer ? await hidden() : document;
    const { promise, resolve } = Promise.withResolvers<boolean>();
    if (signal.aborted) {
      return false;
    }
    const image = owner.createElement("img");
    image.addEventListener("load", () => resolve(true));
    image.addEventListener("error", () => resolve(false));
    image.src = url;
    return await promise;
  };
};
export type FireImage = ReturnType<typeof createImages>;
