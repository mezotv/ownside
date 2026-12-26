const namespace = "http://www.w3.org/2000/svg";
const paths = {
  article: "M6 3h9l4 4v14H6zM14 3v5h5M9 12h7M9 16h7",
  back: "M15 5l-7 7 7 7",
  chat: "M4 5h16v11H9l-5 4z",
  check: "M5 12l5 5 9-10",
  close: "M6 6l12 12M18 6L6 18",
  code: "M9 7l-5 5 5 5M15 7l5 5-5 5",
  collapse: "M20 4l-6 6M14 5v5h5M4 20l6-6M10 19v-5H5",
  comment: "M4 5h16v11H9l-5 4z",
  down: "M6 9l6 6 6-6",
  expand: "M14 4h6v6M20 4l-6 6M10 20H4v-6M4 20l6-6",
  filter: "M4 6h16M7 12h10M10 18h4",
  folder: "M3 6h6l2 2h10v11H3z",
  help: "M12 21a9 9 0 1 1 0-18 9 9 0 0 1 0 18M9.500 9.500a2.500 2.500 0 1 1 3.500 2.300c-.7.3-1 .8-1 1.700M12 17v.01",
  like: "M12 20V5M5 11l7-7 7 7",
  link: "M14 4h6v6M20 4l-9 9M18 14v6H4V6h6",
  next: "M9 5l7 7-7 7",
  play: "M8 5l11 7-11 7z",
  search: "M11 18a7 7 0 1 1 0-14 7 7 0 0 1 0 14M16 16l5 5",
  star: "M12 4l2.500 5.200 5.500.8-4 4 1 5.700-5-2.700-5 2.700 1-5.700-4-4 5.500-.8z",
} as const;
export type DrawingName = keyof typeof paths;

/** Draw an icon. A title names it for people who do not see it. */
export const drawing = (name: DrawingName, title?: string) => {
  const svg = document.createElementNS(namespace, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("class", "drawing");
  if (title) {
    const label = document.createElementNS(namespace, "title");
    label.textContent = title;
    svg.append(label);
  } else {
    svg.setAttribute("aria-hidden", "true");
  }
  const path = document.createElementNS(namespace, "path");
  path.setAttribute("d", paths[name]);
  svg.append(path);
  return svg;
};
const drawings = new Map<string, { icon: string; name: DrawingName }>(
  Object.entries({
    ANNOUNCEMENT: { icon: "DIALOG", name: "star" },
    ARTICLE: { icon: "ARTICLE", name: "article" },
    CUSTOM_LINK: { icon: "WEB_LINK", name: "link" },
    DIALOG: { icon: "DIALOG", name: "star" },
    FUNC_CALL: { icon: "FUNC", name: "code" },
    GUIDE: { icon: "GUIDE", name: "play" },
    KNOWLEDGE_BASE_ARTICLE: { icon: "ARTICLE", name: "article" },
    LINK: { icon: "WEB_LINK", name: "link" },
    SLIDER: { icon: "SLIDER", name: "next" },
    SURVEY: { icon: "SURVEY", name: "comment" },
    category: { icon: "FOLDER", name: "folder" },
  } as const)
);
/** The icon of an item: the picture of the account, or a drawing of the type. */
export const iconOf = (type: string, pictures: Map<string, string>) => {
  const { icon, name } = drawings.get(type) ?? {
    icon: "DIALOG",
    name: "star" as const,
  };
  const picture = pictures.get(icon);
  if (!picture) {
    return drawing(name);
  }
  const image = new Image();
  image.alt = "";
  image.className = "drawing";
  image.src = picture;
  return image;
};
