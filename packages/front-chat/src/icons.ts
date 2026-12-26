import { element } from "@ownside/widget/dom";

const namespace = "http://www.w3.org/2000/svg";
/** Own shapes. The titles are the ones that the original gives to its pictures. */
const icons = {
  article: ["Article", "M6 3h9l4 4v14H6zM9 11h7M9 15h7"],
  attach: [
    "Add Attachment",
    "M20 11l-8.500 8.500a5 5 0 0 1-7-7L13 4a3.500 3.500 0 0 1 5 5l-8.500 8.500a1.800 1.800 0 0 1-2.500-2.500L15 7",
  ],
  back: ["Close", "M15 5l-7 7 7 7"],
  book: [
    "Knowledge Base",
    "M4 19V5a2 2 0 0 1 2-2h14v14H6a2 2 0 0 0 0 4h14v-4M8 7h8M8 11h6",
  ],
  chat: ["Chat", "M4 4h16v12H9l-5 4z"],
  chevron: ["Close", "M4 8l8 8 8-8"],
  close: ["Close Chat", "M2 7l10 10L22 7"],
  closeBanner: ["Close banner", "M4 4l16 16M20 4L4 20"],
  closeToast: ["Close Toast", "M4 4l16 16M20 4L4 20"],
  contract: ["Expand window", "M20 10h-6V4M14 10l7-7M4 14h6v6M10 14l-7 7"],
  down: ["Scroll to bottom", "M12 5v14M6 13l6 6 6-6"],
  download: ["Download Circle", "M12 6v10M8 12l4 4 4-4M8 19h8"],
  dropdown: ["Open Dropdown", "M4 8l8 8 8-8"],
  edit: ["restart", "M4 20h4L20 8l-4-4L4 16zM13 7l4 4"],
  error: [
    "Error",
    "M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18M12 7.500v6M12 16.500v.1",
  ],
  expand: ["Expand window", "M14 4h6v6M20 4l-7 7M10 20H4v-6M4 20l7-7"],
  external: ["External link", "M14 4h6v6M20 4l-9 9M18 14v6H4V6h6"],
  file: [undefined, "M6 3h9l4 4v14H6zM14 3v5h5"],
  folder: ["Folder outline", "M3 6h6l2 2h10v11H3z"],
  history: [
    "conversation history",
    "M12 4a8 8 0 1 0 0 16a8 8 0 1 0 0-16M12 8v4.500l3 2",
  ],
  launcher: [
    undefined,
    "M28 17c-6.600 0-12 4.300-12 9.700 0 3 1.700 5.700 4.400 7.500L19.500 39l5.600-3.100c.9.200 1.900.3 2.900.3 6.600 0 12-4.300 12-9.700S34.600 17 28 17z",
  ],
  mute: [
    "Mute",
    "M4 9h4l5-4v14l-5-4H4zM16.500 9a4 4 0 0 1 0 6M19 6a8 8 0 0 1 0 12",
  ],
  restart: ["restart", "M4.500 9.500A8 8 0 1 1 4 13M4 4.500v5h5"],
  search: [
    "Search",
    "M10.500 4a6.500 6.500 0 1 0 0 13a6.500 6.500 0 1 0 0-13M15.500 15.500L21 21",
  ],
  send: ["Send Message", "M3 20.500l18-8.500L3 3.500v6.600l12 1.900-12 1.900z"],
  sparkles: [
    "Sparkles",
    "M10 5l1.700 4.800L16.500 11.500l-4.800 1.700L10 18l-1.700-4.800L3.500 11.500l4.800-1.700zM18 3l.8 2.200L21 6l-2.200.8L18 9l-.8-2.200L15 6l2.200-.8z",
  ],
  star: ["Star", "M12 2l3 7 7 3-7 3-3 7-3-7-7-3 7-3z"],
  unmute: ["Mute", "M4 9h4l5-4v14l-5-4H4zM17 9.500l5 5M22 9.500l-5 5"],
  warning: ["Warning", "M12 3.500l9.500 17h-19zM12 10v5M12 17.500v.1"],
} as const;
export type IconName = keyof typeof icons;
const solid = new Set<IconName>(["launcher", "send", "sparkles", "star"]);

export const icon = (name: IconName, size = 20, title?: string) => {
  const [given, path] = icons[name];
  const svg = document.createElementNS(namespace, "svg");
  const outline = document.createElementNS(namespace, "path");
  const box = name === "launcher" ? 56 : 24;
  svg.setAttribute("viewBox", `0 0 ${box} ${box}`);
  svg.setAttribute("width", String(size));
  svg.setAttribute("height", String(size));
  svg.setAttribute("aria-hidden", "true");
  const label = title ?? given;
  if (label) {
    svg.setAttribute("title", label);
  }
  outline.setAttribute("d", path);
  if (solid.has(name)) {
    outline.setAttribute("fill", "currentColor");
  } else {
    outline.setAttribute("fill", "none");
    outline.setAttribute("stroke", "currentColor");
    outline.setAttribute("stroke-width", size < 16 ? "3" : "2");
    outline.setAttribute("stroke-linecap", "round");
    outline.setAttribute("stroke-linejoin", "round");
  }
  svg.append(outline);
  return svg;
};

interface Button {
  className?: string;
  label: string;
  name: IconName;
  onClick: (event: MouseEvent) => void;
  size?: number;
  title?: string;
}
/** A button with a picture. Its name shows while the pointer rests on it. */
export const iconButton = ({
  className = "",
  label,
  name,
  onClick,
  size,
  title,
}: Button) => {
  const node = element(
    "button",
    {
      "aria-label": label,
      class: `fc-icon ${className}`.trim(),
      "data-tip": label,
      type: "button",
    },
    icon(name, size, title)
  );
  node.addEventListener("click", onClick);
  return node;
};
export const textButton = (
  text: string,
  className: string,
  onClick: () => void
) => {
  const node = element("button", { class: className, type: "button" }, text);
  node.addEventListener("click", onClick);
  return node;
};
