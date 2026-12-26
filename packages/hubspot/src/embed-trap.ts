import type { View } from "./forms-view.js";

const names = ["message", "comments", "subject", "feedback", "inquiry"];
/** A field that only programs fill in, because nobody sees it. */
export const createTrap = (htmlId: string) => {
  const name = names[Math.floor(Math.random() * names.length)] ?? "message";
  let input: HTMLInputElement | undefined;
  return {
    /** Whether something is in the field. HubSpot does not receive the text. */
    close() {
      input?.removeAttribute("name");
      return input?.value ? 1 : 0;
    },
    view: (): View => ({
      attributes: {
        "aria-hidden": "true",
        style:
          "position: absolute; left: 0px; top: 0px; width: 1px; height: 1px; overflow: hidden; opacity: 0;",
      },
      children: [
        {
          attributes: {
            autocomplete: "off",
            "data-1p-ignore": "",
            "data-lpignore": "true",
            id: `${htmlId}-${name}`,
            tabindex: -1,
            type: "text",
          },
          mounted(element) {
            // SAFETY: This view creates an input.
            input = element as HTMLInputElement;
            input.name = name;
          },
          tag: "input",
        },
      ],
      key: "trap",
      tag: "div",
    }),
  };
};
