/** Write an address again, with its parameters encoded in one way. */
const rewrite = (
  address: string,
  change: (name: string, value: string) => string
) => {
  const url = new URL(address, document.baseURI);
  const query = [...url.searchParams]
    .map(
      ([name, value]) =>
        `${encodeURIComponent(name)}=${encodeURIComponent(change(name, value))}`
    )
    .join("&");
  return `${url.origin}${url.pathname}${query && `?${query}`}${url.hash}`;
};
export const contentAddress = (address: string) =>
  rewrite(address, (_name, value) => value);
/** Give the ID that joins two pages the time of this redirect. */
export const redirectAddress = (address: string) => {
  const now = Math.round(Date.now() / 1000);
  return rewrite(address, (name, value) =>
    name === "adobe_mc_sdid"
      ? value.replace(/\|TS=\d+/u, `|TS=${String(now)}`)
      : value
  );
};
