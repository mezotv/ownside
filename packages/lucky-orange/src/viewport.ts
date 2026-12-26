/** The visible part of the page. */
export const viewportSize = () => ({
  height: window.innerHeight || document.documentElement.clientHeight,
  width: window.innerWidth || document.documentElement.clientWidth,
});

/** The whole page. */
export const pageSize = () => {
  const { body, documentElement: root } = document;
  return {
    height: Math.max(
      body?.scrollHeight ?? 0,
      body?.offsetHeight ?? 0,
      root.clientHeight,
      root.scrollHeight,
      root.offsetHeight
    ),
    width: Math.max(
      body?.scrollWidth ?? 0,
      body?.offsetWidth ?? 0,
      root.clientWidth,
      root.scrollWidth,
      root.offsetWidth
    ),
  };
};
export const scrollOffset = () => ({
  left: window.scrollX,
  top: window.scrollY,
});

export const urlParts = (address = location.href) => {
  const { hash, host, href, pathname, port, protocol, search } = new URL(
    address
  );
  return { hash, host, href, path: pathname, port, protocol, search };
};
export type UrlParts = ReturnType<typeof urlParts>;
