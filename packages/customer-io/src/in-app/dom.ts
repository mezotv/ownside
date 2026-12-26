/** Find an element by its identifier or by a selector. */
export const find = (target: string | null | undefined): HTMLElement | null => {
  if (!target) {
    return null;
  }
  try {
    return (
      document.querySelector<HTMLElement>(`#${CSS.escape(target)}`) ??
      document.querySelector<HTMLElement>(target)
    );
  } catch {
    // The account wrote the selector, and it may not be valid.
    return null;
  }
};

/** Wait for an element that the page adds later. */
export const waitFor = async (
  target: string,
  limit: number,
  signal: AbortSignal
) => {
  const present = find(target);
  if (present || signal.aborted) {
    return present;
  }
  const { promise, resolve } = Promise.withResolvers<HTMLElement | null>();
  const observer = new MutationObserver(() => {
    const added = find(target);
    if (added) {
      resolve(added);
    }
  });
  observer.observe(document.documentElement, {
    childList: true,
    subtree: true,
  });
  const stop = AbortSignal.any([signal, AbortSignal.timeout(limit)]);
  stop.addEventListener("abort", () => resolve(null), { once: true });
  const result = await promise;
  observer.disconnect();
  return result;
};

type Children = (Node | string)[];
/** Create an element with properties and children. */
export const create = <Tag extends keyof HTMLElementTagNameMap>(
  tag: Tag,
  properties: Partial<HTMLElementTagNameMap[Tag]> = {},
  ...children: Children
): HTMLElementTagNameMap[Tag] => {
  const created = Object.assign(document.createElement(tag), properties);
  created.append(...children);
  return created;
};

/** Create an element whose look depends on the message. */
export const styled = <Tag extends keyof HTMLElementTagNameMap>(
  tag: Tag,
  properties: Partial<HTMLElementTagNameMap[Tag]>,
  css: string,
  ...children: Children
) => {
  const created = create(tag, properties, ...children);
  created.style.cssText = css;
  return created;
};

export const addStyles = (id: string, css: string) => {
  if (!find(id)) {
    document.head.append(create("style", { id, textContent: css }));
  }
};

/** Add an element to the body, also while the page still loads. */
export const addToBody = (added: HTMLElement, signal: AbortSignal) => {
  if (signal.aborted) {
    return;
  }
  // The body is missing while a script in the head runs.
  const body: HTMLElement | null = document.body;
  if (body) {
    body.append(added);
    return;
  }
  document.addEventListener(
    "DOMContentLoaded",
    () => document.body.append(added),
    { once: true, signal }
  );
};

/** Whether a link is safe to follow. A script address is not. */
export const isWebAddress = (address: string) =>
  URL.canParse(address, location.href) &&
  /^https?:$/u.test(new URL(address, location.href).protocol);

const trimPath = (path: string) => path.replace(/\/+$/u, "") || "/";
/** Compare a page with the one that is open, without its query. */
export const isCurrentPage = (address: string) =>
  !URL.canParse(address, location.href) ||
  trimPath(new URL(address, location.href).pathname) ===
    trimPath(location.pathname);
