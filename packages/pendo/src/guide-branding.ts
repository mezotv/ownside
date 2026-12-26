import type { Context } from "./context.js";
import { pollTypes } from "./guide-model.js";
import type { Guide } from "./guide-types.js";

const page =
  "https://www.pendo.io/pendo-free/nps?utm_source=pendo_app&utm_medium=branded-nps&utm_campaign=free-branded-nps";

/** Free accounts show who made a survey about recommendations. */
export const addBranding = (
  { config, hub }: Context,
  find: (id: string) => Guide | undefined
) => {
  if (!config.flag("isPendoFree")) {
    return;
  }
  const host = config.text("contentHost") ?? "cdn.pendo.io";
  const base = host.includes("://") ? host : `https://${host}`;
  hub.on("guideEvent", ({ props, type }) => {
    const first = find(String(props.guide_id))?.steps[0];
    const box = first?.view?.base.lastElementChild;
    if (
      type !== "guideSeen" ||
      !first ||
      !pollTypes(first)?.includes("NPSRating") ||
      !(box instanceof HTMLElement) ||
      !box.dataset.verticalAlignment
    ) {
      return;
    }
    const link = document.createElement("a");
    link.href = page;
    link.target = "_blank";
    link.style.display = "inline-block";
    const image = document.createElement("img");
    image.src = `${base}/img/nps-branding.png`;
    link.append(image);
    const holder = document.createElement("div");
    Object.assign(holder.style, { lineHeight: "0", padding: "8px" });
    if (box.dataset.verticalAlignment.includes("Bottom")) {
      Object.assign(holder.style, { bottom: "100%", position: "absolute" });
    }
    if (box.style.width) {
      holder.style.paddingLeft = "0";
    }
    holder.append(link);
    box.append(holder);
  });
};
