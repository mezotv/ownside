/** Read the origins that a site names. A mistake must not trust anybody else. */
export const readOrigins = (addresses: readonly string[] = []) =>
  new Set(
    addresses.map((address) => {
      const origin = URL.canParse(address) ? new URL(address).origin : "null";
      if (origin === "null") {
        throw new TypeError(
          "Expected an origin such as https://www.example.com"
        );
      }
      return origin;
    })
  );

/** The origin of a window that this script can read. Sandboxed pages have none. */
export const readableOrigin = (view: Window) => {
  try {
    return view.origin === "null" ? undefined : view.origin;
  } catch {
    // The window belongs to another origin.
  }
};
