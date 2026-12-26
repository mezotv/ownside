import { fieldsOf, listOf, textOf } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import type { Api } from "./api.js";
import type { Site } from "./settings.js";

export interface Theme {
  /** The class name part that account CSS can use. */
  id: string;
  sheet: string;
  /** All its settings, such as the colour of beacons. */
  styling: Fields;
}

/** Account CSS: the default theme, and the one that a step names. */
export const createThemes = (api: Api, site: Site) => {
  const loaded = new Map<string, Promise<Fields | undefined>>();
  const known = new Map<string, Theme>();
  const standard = textOf(site.styling.globalStyling) ?? "";
  const fetchTheme = (id: string) => {
    const pending = loaded.get(id) ?? api.theme(id);
    loaded.set(id, pending);
    return pending;
  };
  const fonts = new Set<string>();
  const loadFonts = (addresses: string[]) => {
    for (const address of addresses) {
      if (!fonts.has(address) && address.startsWith("https://")) {
        fonts.add(address);
        const link = document.createElement("link");
        link.rel = "stylesheet";
        link.href = address;
        document.head.append(link);
      }
    }
  };
  return {
    /** The CSS of an experience's theme. Its fonts load for the whole page. */
    async experience(id: string) {
      const answer = await fetchTheme(id);
      const { css, json } = fieldsOf(answer?.theme);
      const { general, typekitId = answer?.typekitId } = fieldsOf(json);
      const { bodyFontUrl, headerFontUrl } = fieldsOf(general);
      loadFonts([
        ...listOf([headerFontUrl, bodyFontUrl]).flatMap(
          (address) => textOf(address) ?? []
        ),
        ...(typekitId
          ? [
              `https://use.typekit.net/${encodeURIComponent(String(typekitId))}.css`,
            ]
          : []),
      ]);
      return {
        sheets: [answer?.globalStyling, css].flatMap(
          (text) => textOf(text) ?? []
        ),
      };
    },
    /** A theme that was loaded before. */
    known: (id: string | undefined) => known.get(id ?? ""),
    async load(style: Value): Promise<Theme> {
      if (!style) {
        const id = textOf(site.styling.id) || "-default";
        return { id, sheet: standard, styling: site.styling };
      }
      const id = String(style);
      const styling = (await fetchTheme(id)) ?? site.styling;
      const theme = {
        id,
        sheet: textOf(styling.globalStyling) ?? "",
        styling,
      };
      known.set(id, theme);
      return theme;
    },
  };
};
export type Themes = ReturnType<typeof createThemes>;
