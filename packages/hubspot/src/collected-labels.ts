import { memberOf } from "@ownside/core/forms";

const spaces = / +/gu;
const noise = /required|:|\*|\n|\r/giu;
const unread = new Set(["TEXTAREA", "SELECT", "OPTION", "STYLE", "SCRIPT"]);

/** Drop the noise of a line, and everything from its first to its last bracket. */
const cleanLine = (line: string) => {
  const start = line.indexOf("(");
  const end = line.lastIndexOf(")");
  const parts =
    start === -1 || end < start
      ? [line]
      : [line.slice(0, start), line.slice(end + 1)];
  return parts.map((part) => part.replaceAll(noise, "")).join("");
};
export const cleanLabel = (text: string | null | undefined) =>
  (text ?? "")
    .split(/(?<=[\n\r\u2028\u2029])/u)
    .map(cleanLine)
    .join("")
    .replaceAll(spaces, " ")
    .trim();
/** The key inside the last brackets of a name such as `contact[email]`. */
export const plainName = (name: string) => {
  const [inner] = /[^[\]]+(?=\])/u.exec(name) ?? [];
  return inner ?? name.replace(/\[\]$/u, "");
};
export const isList = (name: string) => name.endsWith("[]");

/** The nearest ancestor of an answer inside its form. */
export const ancestor = (form: Element, start: Element, tag: string) => {
  const found = start.closest(tag);
  return found && found !== form && memberOf(form, "contains").call(form, found)
    ? found
    : undefined;
};
const firstText = (element: Element | undefined) =>
  [...(element?.childNodes ?? [])].find(({ nodeType }) => nodeType === 3)
    ?.nodeValue ?? "";
export const labelFor = (form: Element, element: Element, name: string) => {
  const value = element.getAttribute(name);
  return value
    ? (memberOf(form, "querySelector").call(
        form,
        `label[for="${CSS.escape(value)}"]`
      )?.textContent ?? "")
    : "";
};
/**
 * Text near an answer. HubSpot skips every other level of the elements. In a nested
 * element it reads the node at the position of that element, once per node. The labels
 * name properties in HubSpot, so they must stay the same.
 */
const nearbyText = (node: Node): string => {
  if (node.nodeType === 3) {
    return node.nodeValue ?? "";
  }
  return [...node.childNodes]
    .map((child, index) => {
      if (child.nodeType === 3) {
        return child.nodeValue ?? "";
      }
      const inner = child.childNodes[index];
      return inner && !unread.has(child.nodeName)
        ? nearbyText(inner).repeat(child.childNodes.length)
        : "";
    })
    .join("");
};
const siblingText = (node: Node) => {
  let before = node.previousSibling;
  let after = node.nextSibling;
  while (before || after) {
    const text =
      (before && cleanLabel(nearbyText(before))) ||
      (after && cleanLabel(nearbyText(after)));
    if (text) {
      return text;
    }
    before = before?.previousSibling ?? null;
    after = after?.nextSibling ?? null;
  }
  return "";
};
const parentText = (form: Element, element: Element) => {
  let parent = element.parentElement;
  for (let level = 0; parent && parent !== form && level < 3; level += 1) {
    const text = siblingText(parent);
    if (text) {
      return text;
    }
    parent = parent.parentElement;
  }
  return "";
};

/** Find the wording of each answer. A wording counts for one answer only. */
export const labelReader = (form: Element) => {
  const used = new Set<string>();
  const once = (text: string | null) => {
    const label = cleanLabel(text);
    if (used.has(label)) {
      return "";
    }
    used.add(label);
    return label;
  };
  return (
    element: HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement
  ) => {
    const named = () => {
      const label = once(labelFor(form, element, "name"));
      return element.type === "radio" ? "" : label;
    };
    return (
      once(labelFor(form, element, "id")) ||
      once(firstText(ancestor(form, element, "label"))) ||
      named() ||
      once(siblingText(element)) ||
      once(firstText(ancestor(form, element, "p"))) ||
      once(element.getAttribute("placeholder")) ||
      once(parentText(form, element)) ||
      plainName(element.name) ||
      element.id
    );
  };
};
