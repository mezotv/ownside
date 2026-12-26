/** The window of a page or of a frame. Each has its own prototypes. */
export type View = Window & typeof globalThis;

/** Size of the area that the page is laid out in, without its scroll bars. */
export const layoutSize = ({ document }: View) => {
  const { body, compatMode, documentElement } = document;
  const root = compatMode === "BackCompat" ? body : documentElement;
  return {
    height: root?.clientHeight ?? 0,
    width: root?.clientWidth ?? 0,
  };
};

export const doctypeOf = ({ doctype }: Document) => {
  if (!doctype) {
    return "";
  }
  const { name, publicId, systemId } = doctype;
  const publicPart = publicId ? ` PUBLIC "${publicId}"` : "";
  const systemKeyword = !publicId && systemId ? " SYSTEM" : "";
  const systemPart = systemId ? ` "${systemId}"` : "";
  return `<!DOCTYPE ${name}${publicPart}${systemKeyword}${systemPart}>`;
};
