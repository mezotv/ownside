const seconds = () => Math.round(Date.now() / 1000);

const separate = (address: string) => {
  const hash = address.indexOf("#");
  return hash > 0
    ? [address.slice(0, hash), address.slice(hash)]
    : [address, ""];
};

/** Add a parameter to an address, at a position when that matters. */
export const addParameter = (
  address: string,
  name: string,
  value: string,
  position?: number
) => {
  const [base = "", hash = ""] = separate(address);
  const pair = `${encodeURIComponent(name)}=${encodeURIComponent(value)}`;
  const mark = base.indexOf("?");
  if (mark === -1) {
    return `${base}?${pair}${hash}`;
  }
  const pairs = base.slice(mark + 1).split("&");
  pairs.splice(position ?? pairs.length, 0, pair);
  return `${base.slice(0, mark)}?${pairs.join("&")}${hash}`;
};

/** Read `adobe_mc` or `adobe_mc_sdid` from an address: `NAME=value|...|TS=seconds`. */
export const readHandover = (name: string, address = location.href) => {
  const found = new RegExp(`[?&#]${name}=(?<text>[^&#]*)`, "u").exec(address);
  try {
    const text = decodeURIComponent(found?.groups?.text ?? "");
    const pairs = new Map(
      text.split("|").map((pair) => {
        const [key = "", value = ""] = pair.split("=");
        return [key, decodeURIComponent(value)] as const;
      })
    );
    return text ? pairs : undefined;
  } catch {
    // A cut or malformed address carries no identity.
  }
};
export const ageOf = (handover: ReadonlyMap<string, string>) =>
  seconds() - Number(handover.get("TS") ?? Number.NaN);

/** Write a set of values that another site can read from the address. */
export const handoverText = (values: [string, string | undefined][]) =>
  [
    ...values.flatMap(([name, value]) =>
      value && value !== "NONE" ? [`${name}=${encodeURIComponent(value)}`] : []
    ),
    `TS=${seconds()}`,
  ].join("|");
