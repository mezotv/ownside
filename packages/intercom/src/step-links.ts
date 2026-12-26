import { textOf } from "@ownside/core/values";

const scheme = "intercom:plan_step:";

export interface Step {
  id: string;
  title: string;
}

/** Take the links to steps of a plan out of a text. Their words stay. */
export const takeSteps = (html: string) => {
  if (!html.includes(scheme)) {
    const none: Step[] = [];
    return { html, steps: none };
  }
  const { body } = new DOMParser().parseFromString(html, "text/html");
  const steps = [
    ...body.querySelectorAll<HTMLElement>(`a[href^="${scheme}"]`),
  ].map((link): Step => {
    const id = (link.getAttribute("href") ?? "").slice(scheme.length);
    const text = textOf(link.textContent) ?? "";
    link.replaceWith(...link.childNodes);
    const title = text.replace(/^Next step:\s*/iu, "");
    return {
      id,
      title: title.endsWith("→") ? title.slice(0, -1).trimEnd() : title,
    };
  });
  return { html: body.innerHTML, steps };
};
