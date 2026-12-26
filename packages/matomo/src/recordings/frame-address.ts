const holders = new Map([
  ["embed", "src"],
  ["frame", "src"],
  ["iframe", "src"],
  ["object", "data"],
]);
const mediaType = /^[\w.+-]+\/[\w.+-]+(?=[,;])/u;

/**
 * The address of a frame without a document that is written into it. No privacy rule can
 * mask such a document. Only the media type of a `data:` address stays.
 */
export const frameAddress = (element: Element, name: string, value: string) => {
  if (holders.get(element.localName) !== name || !URL.canParse(value)) {
    return value;
  }
  const { pathname, protocol } = new URL(value);
  if (protocol === "data:") {
    return `data:${mediaType.exec(pathname)?.[0].toLowerCase() ?? ""}`;
  }
  return /^javascript:$/u.test(protocol) ? protocol : value;
};
