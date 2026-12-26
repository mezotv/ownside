import { element } from "@ownside/widget/dom";
import type { WidgetHost } from "@ownside/widget/host";
import { openModal } from "@ownside/widget/modal";

export interface MenuItem {
  label: string;
  onSelect: () => void;
}

/** A button in the header that shows what else the visitor can do. */
export const createMenu = (label: string, items: () => readonly MenuItem[]) => {
  const list = element("div", {
    class: "menu surface",
    hidden: true,
    role: "menu",
  });
  const button = element(
    "button",
    {
      "aria-expanded": "false",
      "aria-haspopup": "menu",
      "aria-label": label,
      class: "icon",
      hidden: true,
      title: label,
      type: "button",
    },
    element("span", { "aria-hidden": "true" }, "⋯")
  );
  const setOpen = (open: boolean) => {
    list.hidden = !open;
    button.setAttribute("aria-expanded", String(open));
    list.replaceChildren(
      ...(open ? items() : []).map((item) => {
        const entry = element(
          "button",
          { role: "menuitem", type: "button" },
          item.label
        );
        entry.addEventListener("click", () => {
          setOpen(false);
          button.focus({ preventScroll: true });
          item.onSelect();
        });
        return entry;
      })
    );
  };
  const move = (step: number) => {
    const entries = [...list.querySelectorAll("button")];
    const current = entries.findIndex((entry) => entry.matches(":focus"));
    entries.at((current + step) % entries.length)?.focus();
  };
  button.addEventListener("click", () => {
    setOpen(Boolean(list.hidden));
    list.querySelector("button")?.focus({ preventScroll: true });
  });
  list.addEventListener("keydown", (event) => {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      move(event.key === "ArrowDown" ? 1 : -1);
    } else if (event.key === "Escape") {
      event.stopPropagation();
      setOpen(false);
      button.focus({ preventScroll: true });
    }
  });
  return {
    button,
    close: () => setOpen(false),
    list,
    update() {
      button.hidden = items().length === 0;
    },
  };
};

/** Ask the visitor before something happens that they cannot take back. */
export const confirm = async (
  host: WidgetHost,
  question: string,
  labels: { no: string; yes: string }
) => {
  const { promise, resolve } = Promise.withResolvers<boolean>();
  const no = element(
    "button",
    { class: "secondary", type: "button" },
    labels.no
  );
  const yes = element(
    "button",
    { class: "primary", type: "button" },
    labels.yes
  );
  const modal = openModal(
    host,
    element(
      "div",
      {},
      element("p", {}, question),
      element("div", { class: "buttons" }, no, yes)
    ),
    { label: question, onDismiss: () => resolve(false), width: 340 }
  );
  modal.element.setAttribute("role", "alertdialog");
  no.addEventListener("click", () => resolve(false));
  yes.addEventListener("click", () => resolve(true));
  const agreed = await promise;
  modal.dispose();
  return agreed;
};
