import type { Fields } from "@ownside/core/values";
import { isPresent } from "@ownside/core/values";

import type { EngagementHost } from "./engagement.js";

/** These are sent as they are and win over the facts of the app. */
const plain = new Set(["gcx", "ru"]);

/**
 * Reports from the web view of a desktop app. The app hands over the engagement
 * and its own facts, and PX takes the reports as JSON.
 */
export class DesktopReports {
  /** Facts of the app that every report carries. */
  payload: Fields = {};
  readonly #host: EngagementHost;
  constructor(host: EngagementHost) {
    this.#host = host;
  }
  get isOn() {
    return this.#host.visitor.isDesktop;
  }
  /** Request parameters as the fields of a JSON body. */
  fieldsOf(parameters: Fields): Fields {
    const known = Object.entries(parameters).filter(
      ([, value]) => isPresent(value) && value !== ""
    );
    const encoded = known.map(([name, value]) => [
      name,
      encodeURIComponent(String(value)),
    ]);
    const asGiven = known.filter(([name]) => plain.has(name));
    return {
      ...Object.fromEntries(encoded),
      ...this.payload,
      ...Object.fromEntries(asGiven),
    };
  }
  send(path: string, body: Fields) {
    const { settings, transport } = this.#host;
    transport.send(`${settings.api}/v1/desktop/engagement/${path}`, {
      body,
      isJson: true,
    });
  }
  /** Tell the app how much room an engagement takes. */
  resized(type: string, id: string, box: HTMLElement, fixed: Fields) {
    if (!this.isOn) {
      return;
    }
    const { height, width } = box.getBoundingClientRect();
    this.#host.hub.emit("engagementResize", {
      engagementId: id,
      engagementType: type,
      fixedHeight: fixed.isAutoHeight ? height : fixed.height,
      fixedWidth: fixed.width,
      height,
      width,
    });
  }
  /** Let the app open a link. */
  follow(type: string, id: string, link: string, isClosing: boolean) {
    this.#host.hub.emit("engagementLinkClick", {
      close: isClosing,
      engagementId: id,
      engagementType: type,
      link,
    });
  }
}
