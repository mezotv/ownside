export type Child = Node | string;
export const element = <Tag extends keyof HTMLElementTagNameMap>(
  tag: Tag,
  attributes: Record<string, string> = {},
  ...children: Child[]
): HTMLElementTagNameMap[Tag] => {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(attributes)) {
    node.setAttribute(name, value);
  }
  node.append(...children);
  return node;
};
export const onClick = (node: HTMLElement, task: () => void) =>
  node.addEventListener("click", (event) => {
    event.preventDefault();
    task();
  });
export const button = (
  label: Child,
  attributes: Record<string, string>,
  task?: () => void
) => {
  const node = element("button", { type: "button", ...attributes }, label);
  if (task) {
    onClick(node, task);
  }
  return node;
};
export const show = (node: HTMLElement, visible: boolean, style = "block") => {
  node.style.display = visible ? style : "none";
};
