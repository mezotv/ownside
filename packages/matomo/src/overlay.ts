import type { Label } from "./types.js";

const name = "Matomo_Overlay";
const start =
  /index\.php\?module=Overlay&action=startOverlaySession&idSite=(?<site>\d+)&period=(?<period>[^&]+)&date=(?<date>[^&]+)(?:&segment=(?<segment>[^&]*))?/u;

/**
 * Tell if an administrator opened the page from Matomo's page overlay. The window
 * keeps a name so that later pages in it are not counted as visits either.
 */
export const isOverlay = (siteId: Label) => {
  const found = start.exec(document.referrer)?.groups;
  if (found) {
    if (found.site !== String(siteId)) {
      return false;
    }
    const { date, period, segment = "" } = found;
    window.name = [name, period, date, segment].join("###");
  }
  const parts = window.name.split("###");
  return parts.length === 4 && parts[0] === name;
};
