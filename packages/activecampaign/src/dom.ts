type Children = readonly (Node | string | undefined)[];

/** Build elements for the document inside the chat frame. */
export const createBuilder = (page: Document) => ({
  icon(path: string) {
    const namespace = "http://www.w3.org/2000/svg";
    const image = page.createElementNS(namespace, "svg");
    image.setAttribute("viewBox", "0 0 24 24");
    image.setAttribute("aria-hidden", "true");
    const outline = page.createElementNS(namespace, "path");
    outline.setAttribute("d", path);
    image.append(outline);
    return image;
  },
  make<Tag extends keyof HTMLElementTagNameMap>(
    tag: Tag,
    className: string,
    children: Children = []
  ) {
    const node = page.createElement(tag);
    if (className) {
      node.className = className;
    }
    node.append(...children.filter((child) => child !== undefined));
    return node;
  },
  page,
});
export type Builder = ReturnType<typeof createBuilder>;

export const icons = {
  bubble:
    "M4 3h16a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2h-8l-6 4v-4H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z",
  cross:
    "M19 6.4 17.6 5 12 10.6 6.4 5 5 6.4l5.6 5.6L5 17.6 6.4 19l5.6-5.6 5.6 5.6 1.4-1.4-5.6-5.6z",
};

const hex = /^#?(?<digits>[\da-f]{6}|[\da-f]{3})$/iu;
export const readColor = (value: string, fallback = "#f2f2f2") => {
  const digits = hex.exec(value.trim())?.groups?.digits;
  return digits ? `#${digits}` : fallback;
};
export const isLight = (value: string) => {
  const channels = Number.parseInt(readColor(value).slice(1), 16);
  const red = Math.floor(channels / 65_536) % 256;
  const green = Math.floor(channels / 256) % 256;
  return 0.2126 * red + 0.7152 * green + 0.0722 * (channels % 256) > 183;
};

const link =
  /(?<address>(?:https?:\/\/|www\.)[^\s<>"]+[^\s<>".,!?:;')\]])|(?<email>[\w.+-]+@[\w-]+(?:\.[\w-]+)+)/giu;

/** Turn addresses in plain text into links. */
export const linkText = ({ make }: Builder, text: string) => {
  const nodes: (Node | string)[] = [];
  let end = 0;
  for (const match of text.matchAll(link)) {
    const [found] = match;
    const anchor = make("a", "linkified", [found]);
    if (match.groups?.email) {
      anchor.href = `mailto:${found}`;
    } else {
      anchor.href = /^http/iu.test(found) ? found : `http://${found}`;
      anchor.rel = "noopener noreferrer";
    }
    anchor.target = "_blank";
    nodes.push(text.slice(end, match.index), anchor);
    end = match.index + found.length;
  }
  nodes.push(text.slice(end));
  return nodes;
};
