import type { Fields, Value } from "@ownside/core/values";
import {
  fieldsOf,
  isPresent,
  isText,
  listOf,
  parseFields,
  textOf,
} from "@ownside/core/values";
import { element } from "@ownside/widget/dom";
import { safeMedia } from "@ownside/widget/urls";

import { readReply } from "../replies.js";

const variantsOf = (font: Fields) =>
  Object.values(fieldsOf(font.variants)).map(fieldsOf);

/** Google names a variant "regular", "italic", "700" or "700italic". */
const googleVariant = (value: Value) => {
  const match = /^(?<weight>\d{3})?(?<style>italic|regular)?$/u.exec(
    String(value ?? "")
  );
  return match?.[0]
    ? `${match.groups?.style === "italic" ? 1 : 0},${match.groups?.weight ?? 400}`
    : undefined;
};
const googleAddress = (fonts: readonly Fields[]) => {
  const families = fonts.flatMap((font) => {
    const family = textOf(font.family);
    const variants = variantsOf(font)
      .map((variant) => googleVariant(variant.variant_value))
      .filter(isPresent)
      .toSorted();
    return family && variants.length > 0
      ? [
          `family=${encodeURIComponent(family).replaceAll("%20", "+")}:ital,wght@${variants.join(";")}`,
        ]
      : [];
  });
  return families.length > 0
    ? `https://fonts.googleapis.com/css2?${families.join("&")}&display=swap`
    : undefined;
};

const typekitAddress = (font: Fields) => {
  const address = textOf(font.typekit_url);
  const url = address && safeMedia(address);
  if (!url || new URL(url).hostname !== "use.typekit.net") {
    return;
  }
  return url.endsWith(".css") ? url : `${url}.css`;
};

/** A variant such as "n4" or "i7": the style and the hundreds of the weight. */
const createFaces = (font: Fields) =>
  variantsOf(font).flatMap((variant) => {
    const url = safeMedia(textOf(variant.url) ?? "");
    const [style, weight] = textOf(variant.variant_value) ?? "";
    const family = textOf(font.family);
    return url && family && weight
      ? [
          new FontFace(family, `url(${JSON.stringify(url)})`, {
            display: "swap",
            style: style === "i" ? "italic" : "normal",
            weight: `${weight}00`,
          }),
        ]
      : [];
  });

/** Add the fonts that the account uses. The page already has some of them. */
const addFonts = (signal: AbortSignal, reply: Fields) => {
  const existing = new Set(
    [...document.fonts].map(({ family }) =>
      family.replaceAll(/["']/gu, "").toLowerCase()
    )
  );
  const read = (kind: string) =>
    listOf(reply[kind])
      .map(fieldsOf)
      .filter(
        ({ family }) => isText(family) && !existing.has(family.toLowerCase())
      );
  const sheets = new Set(
    [
      googleAddress(read("google")),
      ...read("typekit").map(typekitAddress),
    ].filter(isPresent)
  );
  const links = [...sheets].map((href) =>
    element("link", { href, rel: "stylesheet" })
  );
  const faces = read("custom").flatMap(createFaces);
  document.head.append(...links);
  for (const face of faces) {
    document.fonts.add(face);
  }
  signal.addEventListener(
    "abort",
    () => {
      for (const link of links) {
        link.remove();
      }
      for (const face of faces) {
        document.fonts.delete(face);
      }
    },
    { once: true }
  );
};

/** Forms and reviews use the same fonts, so one load is enough for each start. */
const loaded = new WeakSet<AbortSignal>();

export const loadFonts = async (signal: AbortSignal, company: string) => {
  if (loaded.has(signal)) {
    return;
  }
  loaded.add(signal);
  try {
    const response = await fetch(
      `https://fast.a.klaviyo.com/custom-fonts/api/v1/company-fonts/onsite?company_id=${company}`,
      { signal }
    );
    const reply = parseFields(await readReply(response));
    if (reply && !signal.aborted) {
      addFonts(signal, reply);
    }
  } catch {
    // The forms use the next font of their list.
  }
};
