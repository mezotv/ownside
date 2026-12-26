import { openRoot } from "./launchpad-parts.js";
import { node } from "./nodes.js";

const own = new Set(["defaultstyle", "fallbacktag", "inner-role", "name"]);

/** A part that the account can replace attributes of, with a `refElement` child of its host. */
export const createReference = (): CustomElementConstructor =>
  class extends HTMLElement {
    connectedCallback() {
      const root = this.getRootNode();
      const name = this.getAttribute("name") ?? "";
      const tag = this.getAttribute("fallbackTag") ?? "div";
      const reference =
        root instanceof ShadowRoot
          ? root.host.querySelector(`[refElement="${CSS.escape(name)}"]`)
          : null;
      const role = this.getAttribute("inner-role");
      const inner = node(tag, {
        ...Object.fromEntries(
          [...this.attributes, ...(reference?.attributes ?? [])]
            .filter((attribute) => !own.has(attribute.name.toLowerCase()))
            .map((attribute) => [attribute.name, attribute.value])
        ),
        ...(role ? { role } : null),
      });
      inner.append(node("slot"));
      openRoot(this, this.getAttribute("defaultStyle") ?? "").replaceChildren(
        inner
      );
    }
  };
