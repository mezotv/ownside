import {
  GOOGLE_FONTS,
  HOSTED_FONTS,
  RENAMED_FONTS,
  SUBSETS,
} from "./font-files.js";
import type { GoogleFont, Subset } from "./font-files.js";

const googleHost = "https://fonts.gstatic.com/s/";
const ownHost = "https://font.static.useinsider.com/";

const face = (family: string, source: string, more = "") =>
  `@font-face{font-family:"Insider-${family}";font-display:swap;src:${source}${more}}`;

const googleFaces = (
  family: string,
  { files, local, path }: GoogleFont
): string[] => {
  const installed = local.map((name) => `local("${name}")`).join(",");
  // SAFETY: The keys of the files are the names of the subsets.
  const subsets = Object.entries(files) as [Subset, string][];
  return subsets.map(([subset, file]) =>
    face(
      family,
      `${installed},url(${googleHost}${path}/${file}.woff2) format("woff2")`,
      `;font-style:normal;font-weight:400;unicode-range:${SUBSETS[subset]}`
    )
  );
};
const fileOf = (name: string) => {
  const [family = "", weight = "Regular"] = name.split("-");
  return `${family}/${family}-${weight}`;
};

/** A browser downloads a typeface only when a template uses it. */
export const fontRules = () =>
  [
    ...Object.entries(GOOGLE_FONTS).flatMap(([family, font]) =>
      googleFaces(family, font)
    ),
    ...HOSTED_FONTS.map((name) =>
      face(name, `url(${ownHost}${fileOf(name)}.ttf)`)
    ),
    ...Object.entries(RENAMED_FONTS).map(([name, file]) =>
      face(name, `url(${ownHost}${file}.ttf)`)
    ),
  ].join("");
