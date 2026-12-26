import { parseFields } from "@ownside/core/values";

import type { Campaigns } from "./campaigns.js";
import type { Send } from "./commands.js";
import type { ContextStore } from "./context.js";
import type { Google } from "./google.js";
import type { Lifecycle } from "./lifecycle.js";
import { createMuseChat } from "./muse-chat.js";
import type { MuseChat } from "./muse-chat.js";
import type { Parameters } from "./parameters.js";
import type { Placements } from "./placements.js";
import type { Reports } from "./reports.js";
import type { Runtime } from "./runtime.js";
import { queryValue } from "./urls.js";

const tagName = "dy-chat";
/** Elements stay defined for good, so their clicks go to whoever runs now. */
const clicks = new EventTarget();
const defineButton = () => {
  if (customElements.get(tagName)) {
    return;
  }
  const known = new WeakSet<HTMLElement>();
  customElements.define(
    tagName,
    class extends HTMLElement {
      connectedCallback() {
        if (!known.has(this)) {
          known.add(this);
          this.addEventListener("click", () =>
            clicks.dispatchEvent(new Event("click"))
          );
        }
      }
    }
  );
};

interface MuseParts {
  campaigns: Campaigns;
  context: ContextStore;
  google: Google;
  lifecycle: Lifecycle;
  parameters: Parameters;
  placements: Placements;
  reports: Reports;
  send: Send;
}
/** Open the Shopping Muse chat from the `<dy-chat>` elements of the page. */
export const startMuse = (
  runtime: Runtime,
  {
    campaigns,
    context,
    google,
    lifecycle,
    parameters,
    placements,
    reports,
    send,
  }: MuseParts,
  createChat = createMuseChat
) => {
  const { museId } = campaigns;
  const { hooks, signal } = runtime;
  if (!museId) {
    return;
  }
  let chat: MuseChat | undefined;
  const run = async () => {
    try {
      const chosen = await campaigns.chooseContent(museId);
      const { object, shown, variations } = chosen;
      const [item] = shown;
      if (signal.aborted || !item) {
        return;
      }
      lifecycle.variationSelected(
        chosen,
        Boolean(variations[0]?.isDoNothingCg)
      );
      if (signal.aborted) {
        return;
      }
      if (!chat) {
        const code = parameters
          .forVariation(museId, object, item.name, variations[0]?.params)
          .fill("js", variations[0]?.jsCode);
        const given = parseFields(code);
        if (!given) {
          throw new Error("The settings of the chat are not JSON.");
        }
        chat = createChat(runtime, {
          context: context.current(),
          given,
          placements,
          send,
        });
      }
      google.report({
        campaign: museId,
        controlMethod: lifecycle.controlMethod(object),
        kind: "object",
        names: [item.name],
        object,
      });
      // Google's script can call code of the page, which can withdraw consent.
      if (signal.aborted) {
        return;
      }
      reports.impression(String(object.experiment), [item.id]);
      chat.open();
    } catch (error) {
      hooks.onError?.("Shopping Muse", String(error));
    }
  };
  const open = () => {
    void run();
  };
  clicks.addEventListener("click", open, { signal });
  context.onChange(() => chat?.contextChanged());
  defineButton();
  if (queryValue("dyPreview") === museId) {
    runtime.hub.once("st-ready", open);
  }
};
