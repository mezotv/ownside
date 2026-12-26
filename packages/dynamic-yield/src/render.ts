import { fieldsOf, isText, listOf } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";
import { accountMarkup } from "@ownside/widget/markup";
import { safeLink, safeMedia } from "@ownside/widget/urls";

import type { Shown } from "./lifecycle.js";
import { decodeFields } from "./parameters.js";
import type { Parameters } from "./parameters.js";
import type { Runtime } from "./runtime.js";
import type { EmbedOptions, SmartObject, Variation } from "./site.js";
import { createStyle } from "./styles.js";

/** Elements that run or load something, or that change the whole page. */
const refusedTypes = new Set([
  "base",
  "embed",
  "frame",
  "iframe",
  "link",
  "meta",
  "object",
  "script",
  "style",
]);
/** Create the element that a campaign asks for. */
export const element = (type: Value, className: string) => {
  const isUsable =
    isText(type) && type !== "" && !refusedTypes.has(type.toLowerCase());
  const created = document.createElement(isUsable ? type : "div");
  if (className) {
    created.className = className;
  }
  return created;
};
/** Parse an account's HTML and list the scripts that are left out of it. */
export const readMarkup = (html: string) => {
  const template = document.implementation
    .createHTMLDocument("")
    .createElement("template");
  template.innerHTML = html;
  const scripts = [...template.content.querySelectorAll("script")].map(
    (script) => ({
      code: script.textContent ?? "",
      source: script.getAttribute("src") ?? undefined,
    })
  );
  return { content: accountMarkup(html), scripts };
};
export interface Script {
  code: string;
  element?: HTMLElement | undefined;
  source?: string | undefined;
}
export interface Rendered {
  element: HTMLElement;
  /** Work that has to wait until the element is on the page. */
  finish: () => void;
}
interface Options {
  className: string;
  inline: boolean;
  /** Settings for the items of a list. */
  item?: Fields | undefined;
}
interface Source {
  campaign: string;
  object: SmartObject;
  shown: Shown;
  variation: Variation;
}

const isFilled = (value: Value): value is string =>
  isText(value) && value !== "";

/** Build what a campaign shows. */
export const createRenderer = (runtime: Runtime, parameters: Parameters) => {
  const { hooks, nonce, signal } = runtime;
  const redirects = new Map<string, string>();

  const runScript = (
    { campaign, object, shown }: Omit<Source, "variation">,
    script: Script
  ) => {
    if (!signal.aborted && (script.code.trim() || script.source)) {
      try {
        hooks.onCampaignScript?.({
          campaignId: Number(campaign),
          experienceId: object.id,
          variationId: Number(shown.id),
          ...script,
        });
      } catch (error) {
        hooks.onError?.("campaign script", String(error));
      }
    }
  };
  const loadResources = (source: Source, value: Value) => {
    const { css, js } = decodeFields(value);
    for (const address of listOf(css)) {
      const href = isFilled(address) ? safeLink(address) : undefined;
      if (href) {
        const link = document.createElement("link");
        link.rel = "stylesheet";
        link.type = "text/css";
        link.href = href;
        document.head.append(link);
        signal.addEventListener("abort", () => link.remove());
      }
    }
    for (const address of listOf(js)) {
      if (isFilled(address)) {
        runScript(source, { code: "", source: address });
      }
    }
  };
  const fill = (target: HTMLElement, html: string, css: string) => {
    const { content, scripts } = readMarkup(html);
    target.append(createStyle(css, nonce), content);
    return scripts;
  };
  const linkOf = (campaign: string, address: Value) =>
    isFilled(address)
      ? safeLink(`${redirects.get(campaign) ?? ""}${address}`)
      : undefined;

  const frameFor = (
    source: Source,
    { css, html, js }: Record<"css" | "html" | "js", string>,
    className: string
  ): Rendered => {
    const { height = 0, width = 0 } = source.object;
    const frame = document.createElement("iframe");
    frame.className = className;
    for (const [name, value] of Object.entries({
      frameborder: "0",
      height: String(height),
      hspace: "0",
      marginheight: "0",
      marginwidth: "0",
      scrolling: "no",
      style: `overflow:hidden;background-color:#ffffff;border:0;width:${width}px;height:${height}px;`,
      vspace: "0",
      width: String(width),
    })) {
      frame.setAttribute(name, value);
    }
    return {
      element: frame,
      finish() {
        const page = frame.contentDocument;
        if (!page) {
          return;
        }
        const { content, scripts } = readMarkup(html);
        page.head.append(createStyle(css, nonce));
        for (const address of listOf(
          decodeFields(source.variation.resources).css
        )) {
          const href = isFilled(address) ? safeLink(address) : undefined;
          if (href) {
            const link = page.createElement("link");
            link.rel = "stylesheet";
            link.href = href;
            page.head.append(link);
          }
        }
        page.body.setAttribute(
          "style",
          `margin:0;position: absolute;width:${width}px;height:${height}px;`
        );
        page.body.append(content);
        for (const script of [...scripts, { code: js }]) {
          runScript(source, { ...script, element: frame });
        }
      },
    };
  };
  const image = (
    { campaign, object, variation }: Source,
    className: string,
    address: Value
  ): Rendered => {
    const root = element("div", className);
    const picture = document.createElement("img");
    const { height, width } = object;
    picture.src = isFilled(address) ? (safeMedia(address) ?? "") : "";
    picture.setAttribute("width", String(width));
    picture.setAttribute("height", String(height));
    picture.setAttribute("style", "border:none;z-index:10000;");
    const href = linkOf(campaign, variation.imageLink);
    if (href) {
      const link = document.createElement("a");
      link.href = href;
      link.target = isText(variation.imageLinkTarget)
        ? variation.imageLinkTarget
        : "";
      link.append(picture);
      root.append(link);
    } else {
      root.append(picture);
    }
    return {
      element: root,
      finish() {
        // An image needs nothing more.
      },
    };
  };

  return {
    /** Send the clicks of a campaign's images through another address. */
    addRedirect(campaign: string, address: string) {
      redirects.set(campaign, address);
    },
    build(source: Source, { className, inline, item }: Options): Rendered {
      const { campaign, object, shown, variation } = source;
      const { fill: fillIn } = parameters.forVariation(
        campaign,
        object,
        shown.name,
        variation.params
      );
      const css = fillIn("css", variation.cssCode);
      const html = fillIn("html", variation.htmlCode);
      const js = fillIn("js", variation.jsCode);
      switch (variation.renderType) {
        case "image": {
          return image(source, className, variation.imageUrl);
        }
        case "flash": {
          return image(source, className, variation.backupImageUrl);
        }
        case "rcom":
        case "html": {
          if (variation.renderType === "html" && !inline) {
            return frameFor(source, { css, html, js }, className);
          }
          const custom =
            item && variation.customClass
              ? ` ${fillIn("customClass", variation.customClass)}`
              : "";
          const root = element(
            item?.type,
            item && object.objectType === 2
              ? `${className} dy-item-${campaign}${custom}`
              : className
          );
          if (variation.renderType === "rcom") {
            return {
              element: root,
              finish: () => loadResources(source, variation.resources),
            };
          }
          const scripts = fill(root, html, css);
          loadResources(source, variation.resources);
          return {
            element: root,
            finish() {
              for (const script of [...scripts, { code: js }]) {
                runScript(source, { ...script, element: root });
              }
            },
          };
        }
        default: {
          throw new Error(
            `unsupported render type "${String(variation.renderType)}"`
          );
        }
      }
    },
    /** Build the element around the items of a list. */
    container(
      { campaign, object, shown }: Omit<Source, "variation">,
      options?: EmbedOptions
    ): Rendered & { after: string } {
      const settings = fieldsOf(options?.container);
      const { fill: fillIn } = parameters.forVariation(
        campaign,
        object,
        shown.name,
        settings.params
      );
      const custom = settings.customClass
        ? ` ${fillIn("customClass", settings.customClass)}`
        : "";
      const root = element(settings.type, `dy-container-${campaign}${custom}`);
      if (settings.cssCode) {
        root.append(createStyle(fillIn("css", settings.cssCode), nonce));
      }
      if (settings.htmlCodeBefore) {
        root.append(
          readMarkup(fillIn("htmlCodeBefore", settings.htmlCodeBefore)).content
        );
      }
      return {
        after: settings.htmlCodeAfter
          ? fillIn("htmlCodeAfter", settings.htmlCodeAfter)
          : "",
        element: root,
        finish: () =>
          runScript(
            { campaign, object, shown },
            { code: fillIn("js", settings.jsCode), element: root }
          ),
      };
    },
    /** Add the style and the files of a script campaign, and hand over its code. */
    script(source: Source) {
      const { campaign, object, shown, variation } = source;
      const { fill: fillIn } = parameters.forVariation(
        campaign,
        object,
        shown.name,
        variation.params
      );
      loadResources(source, variation.resources);
      return {
        css: variation.cssCode ? fillIn("css", variation.cssCode) : "",
        js: fillIn("js", variation.jsCode),
        run: (code: string) => runScript(source, { code }),
      };
    },
  };
};
export type Renderer = ReturnType<typeof createRenderer>;
