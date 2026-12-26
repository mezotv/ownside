/** A press with the primary or the middle button, as HubSpot counts them. */
export const isPress = ({ button }: MouseEvent) => button < 2;

const linkNames = ["href", "target"];
/** Turn an element of the page into a button that opens a call to action. */
export const followButton = (button: HTMLElement, run: () => void) => {
  const controller = new AbortController();
  const { signal } = controller;
  const previous = linkNames.map(
    (name) => [name, button.getAttribute(name)] as const
  );
  for (const name of linkNames) {
    button.removeAttribute(name);
  }
  button.classList.add("hs-cta-cursor");
  button.setAttribute("aria-haspopup", "dialog");
  button.setAttribute("tabindex", "0");
  button.addEventListener(
    "mouseup",
    (event) => {
      if (isPress(event)) {
        run();
      }
    },
    { signal }
  );
  button.addEventListener(
    "keypress",
    ({ key }) => {
      if (key === "Enter") {
        run();
      }
    },
    { signal }
  );
  return () => {
    controller.abort();
    button.classList.remove("hs-cta-cursor");
    for (const [name, value] of previous) {
      if (value !== null) {
        button.setAttribute(name, value);
      }
    }
  };
};
