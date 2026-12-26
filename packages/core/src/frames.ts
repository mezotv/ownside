export interface HiddenFrameOptions {
  /** More attributes, such as the ID and title that the vendor uses. */
  attributes?: Record<string, string>;
  url: string | URL;
}

/**
 * Open a vendor's page in an invisible frame, as cookie matching requires. The page
 * keeps its own origin and cannot navigate this one, open windows or show dialogs.
 * The promise settles when the frame has loaded. Aborting the signal removes it.
 */
export const hiddenFrame = (
  signal: AbortSignal,
  { attributes = {}, url }: HiddenFrameOptions
) => {
  const { promise, resolve } = Promise.withResolvers<boolean>();
  if (signal.aborted) {
    resolve(false);
    return promise;
  }
  const frame = document.createElement("iframe");
  const defaults = {
    "aria-hidden": "true",
    height: "0",
    hidden: "",
    sandbox: "allow-same-origin allow-scripts",
    tabindex: "-1",
    width: "0",
  };
  for (const [name, value] of Object.entries({ ...defaults, ...attributes })) {
    frame.setAttribute(name, value);
  }
  frame.style.display = "none";
  frame.addEventListener("load", () => resolve(true), { once: true, signal });
  frame.addEventListener("error", () => resolve(false), {
    once: true,
    signal,
  });
  signal.addEventListener(
    "abort",
    () => {
      frame.remove();
      resolve(false);
    },
    { once: true }
  );
  frame.src = String(url);
  document.body.append(frame);
  return promise;
};
