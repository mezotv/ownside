const isLink = (node: EventTarget | null) =>
  node instanceof HTMLAnchorElement || node instanceof HTMLAreaElement
    ? node
    : undefined;

const linkFrom = (target: EventTarget | null) => {
  let node = target instanceof Node ? target : null;
  while (node && !isLink(node)) {
    node = node.parentNode;
  }
  return isLink(node);
};

/** Find the link a click will follow. Skip fragments, scripts and opted-out links. */
const trackedLink = (event: MouseEvent) => {
  if (![0, 1, 4].includes(event.button) && ![1, 2].includes(event.which)) {
    return;
  }
  const link = linkFrom(event.target);
  const href = link?.href.trim();
  const [page = ""] = location.href.split("#");
  if (
    !link ||
    !href ||
    href.startsWith("#") ||
    href.startsWith(`${page}#`) ||
    href.startsWith("javascript") ||
    link.classList.contains("mchNoDecorate")
  ) {
    return;
  }
  return { href, link };
};

/** Report link clicks once. A replay of the same click within the limit is ignored. */
export const observeLinks = (
  replayLimit: () => number,
  onLink: (href: string) => void
) => {
  let last:
    | { left: number; link: Element; time: number; top: number }
    | undefined;
  const listen = (event: MouseEvent) => {
    const found = trackedLink(event);
    if (!found) {
      return;
    }
    const { clientX: left, clientY: top } = event;
    const time = Date.now();
    if (
      last?.link === found.link &&
      last.left === left &&
      last.top === top &&
      time < last.time + replayLimit()
    ) {
      return;
    }
    last = { left, link: found.link, time, top };
    onLink(found.href);
  };
  document.addEventListener("click", listen, true);
  return () => document.removeEventListener("click", listen, true);
};

/** Create the cookie just before a Marketo form submits, so the lead can be associated. */
export const observeFormButtons = (onSubmit: () => void) => {
  const buttons = [...document.forms]
    .filter((form) => form.classList.contains("lpeRegForm"))
    .flatMap((form) => [...form.elements])
    .filter(
      (element) =>
        (element instanceof HTMLInputElement ||
          element instanceof HTMLButtonElement) &&
        element.type === "submit" &&
        !element.classList.contains("mchNoDecorate")
    );
  for (const button of buttons) {
    button.addEventListener("click", onSubmit, true);
  }
  return () => {
    for (const button of buttons) {
      button.removeEventListener("click", onSubmit, true);
    }
  };
};

/** Copy the visitor cookie into hidden _mkt_trk fields for server-side form posts. */
export const fillHiddenFields = (value: string) => {
  for (const field of document.querySelectorAll<HTMLInputElement>(
    'input[name="_mkt_trk"]'
  )) {
    if (field.type === "hidden") {
      field.value = value;
    }
  }
};
