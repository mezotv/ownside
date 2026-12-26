const namespace = "http://www.w3.org/2000/svg";
interface Drawing {
  className?: string;
  fill?: string;
  lines: string;
  size: number;
  /** The class of the line, which the chat's style colors. */
  part?: string;
  width?: string;
}

const drawings = {
  back: {
    className: "iframe-go-back-svg",
    lines: "M17 10H3m7-7-7 7 7 7",
    size: 20,
  },
  close: {
    className: "dy-muse-header-close-svg",
    lines: "M2 2l12 12M14 2 2 14",
    part: "dy-muse-header-close-path",
    size: 16,
  },
  confirm: { lines: "M7 15l6 6L24 9", size: 30, width: "3" },
  next: { lines: "M3 10h14m-7-7 7 7-7 7", size: 20 },
  photo: {
    lines: "M3 7h4l2-3h6l2 3h4v13H3zM12 10a3 3 0 1 0 0 6 3 3 0 1 0 0-6",
    size: 24,
  },
  previous: { lines: "M17 10H3m7-7-7 7 7 7", size: 20 },
  restart: {
    lines: "M13 8a5 5 0 1 1-2-4l2 2m0-4v4H9",
    part: "dy-muse-header-restart-img",
    size: 16,
  },
  search: { lines: "M10 4a6 6 0 1 0 0 12 6 6 0 1 0 0-12M15 15l6 6", size: 24 },
  send: {
    className: "dy-muse-message-arrow-svg",
    fill: "currentColor",
    lines: "M4 4l17 8-17 8 3-7 7-1-7-1z",
    size: 24,
  },
  similar: {
    lines: "M8 5a5 5 0 1 0 0 10M13 5a5 5 0 1 0 0 10 5 5 0 1 0 0-10",
    size: 20,
  },
} satisfies Record<string, Drawing>;
export type MuseIcon = keyof typeof drawings;

export const drawIcon = (name: MuseIcon) => {
  const { className, fill, lines, part, size, width }: Drawing = drawings[name];
  const svg = document.createElementNS(namespace, "svg");
  svg.setAttribute("viewBox", `0 0 ${size} ${size}`);
  svg.setAttribute("width", String(size));
  svg.setAttribute("height", String(size));
  svg.setAttribute("aria-hidden", "true");
  if (className) {
    svg.setAttribute("class", className);
  }
  const path = document.createElementNS(namespace, "path");
  path.setAttribute("d", lines);
  path.setAttribute("fill", fill ?? "none");
  path.setAttribute("stroke", fill ? "none" : "currentColor");
  path.setAttribute("stroke-width", width ?? "1.5");
  path.setAttribute("stroke-linecap", "round");
  if (part) {
    path.setAttribute("class", part);
  }
  svg.append(path);
  return svg;
};

/** Stands in for a product image that does not load. */
export const missingPicture = `data:image/svg+xml,${encodeURIComponent(
  `<svg xmlns="${namespace}" viewBox="0 0 164 202"><rect width="164" height="202" fill="#e4e8f0"/><path fill="#a4a4b6" d="M60 82h44v38H60zm6 32h32L86 97l-8 10-5-5z"/></svg>`
)}`;
