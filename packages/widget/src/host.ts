import { element } from "./dom.js";
import { baseStyles } from "./styles.js";
import { themeVariables } from "./theme.js";
import type { Theme } from "./theme.js";

export interface HostOptions {
  /** Element ID and a stable hook for page code that needs to find the widget. */
  id: string;
  /** Extra trusted CSS shipped with the calling package. Never pass remote CSS. */
  styles?: string;
  theme?: Theme;
  zIndex?: number;
  parent?: Element;
  dir?: "ltr" | "rtl";
  lang?: string;
}

const sheets = new Map<string, CSSStyleSheet>();
// Constructed sheets are not inline styles, so a strict CSP needs no nonce.
const sheet = (css: string) => {
  const cached = sheets.get(css);
  if (cached) {
    return cached;
  }
  const created = new CSSStyleSheet();
  created.replaceSync(css);
  sheets.set(css, created);
  return created;
};

/** Mount an isolated shadow root. Page CSS cannot reach in and widget CSS cannot leak out. */
export const createHost = ({
  dir,
  id,
  lang,
  parent = document.body,
  styles,
  theme = {},
  zIndex = 2_147_483_000,
}: HostOptions) => {
  const node = element("div", { dir, id, lang });
  const root = node.attachShadow({ mode: "open" });
  root.adoptedStyleSheets = [
    sheet(baseStyles),
    ...(styles ? [sheet(styles)] : []),
  ];
  const applied = new Set<string>();
  const setTheme = (next: Theme) => {
    for (const name of applied) {
      node.style.removeProperty(name);
    }
    applied.clear();
    for (const [name, value] of themeVariables(next)) {
      node.style.setProperty(name, value);
      applied.add(name);
    }
    node.dataset.mode = next.mode ?? "light";
  };
  const setLayer = (layer: number) => {
    if (Number.isInteger(layer)) {
      node.style.setProperty("--ownside-layer", String(layer));
    }
  };
  setTheme(theme);
  setLayer(zIndex);
  parent.append(node);
  return {
    dispose: () => node.remove(),
    element: node,
    root,
    setLayer,
    setTheme,
  };
};

export type WidgetHost = ReturnType<typeof createHost>;
