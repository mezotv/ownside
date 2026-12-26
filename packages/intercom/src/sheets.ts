import { later } from "@ownside/core/client";
import { fieldsOf, isPresent, textOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";
import { element } from "@ownside/widget/dom";
import { safeLink } from "@ownside/widget/urls";

import type { SheetRequest } from "./cards.js";
import { frameSource, isFrom, sheetMessage } from "./frames.js";
import type { Services } from "./services.js";

const closeDelay = 600;
/** Name of the frame inside Intercom's sheet page. */
const innerFrame = "intercom-messenger-sheet";
const ownFrame = "ownside-intercom-sheet";
const rights =
  "allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox allow-downloads";

export interface SheetHandlers {
  /** The visitor is done with it. */
  close: () => void;
  /** The app changed the card that opened it. */
  saved: (uri: string, answer: Fields) => void;
  setTitle: (title: string) => void;
}

/** Page of an app from the workspace, in a frame of its own. */
export const drawSheet = (
  { labels, options, session, signal }: Services,
  { component, uri, url, values }: SheetRequest,
  { close, saved, setTitle }: SheetHandlers
) => {
  // The page receives signed details of the visitor.
  const address = safeLink(url);
  const status = element("p", { role: "status" }, labels.loading);
  if (!address?.startsWith("https://")) {
    return [element("p", { role: "alert" }, labels.formError)];
  }
  const proxied = options.articleFrame === true;
  const foreign = new URL(address).origin !== window.location.origin;
  const frame = element("iframe", {
    allow: "autoplay *; encrypted-media *; fullscreen *; picture-in-picture *",
    class: "article",
    name: proxied ? "intercom-messenger-sheet-proxy" : ownFrame,
    sandbox: proxied || foreign ? `${rights} allow-same-origin` : rights,
    src: proxied ? frameSource() : undefined,
    title: labels.app,
  });
  const field = element("input", { name: "intercom_data", type: "hidden" });
  const form = element(
    "form",
    {
      hidden: true,
      method: "post",
      target: proxied ? innerFrame : ownFrame,
    },
    field
  );
  form.action = address;

  const fail = () => {
    status.hidden = false;
    status.textContent = labels.formError;
  };
  const submit = async (payload: Fields) => {
    status.hidden = false;
    status.textContent = labels.loading;
    // oxlint-disable-next-line sort-keys -- The service receives the fields in this order.
    const answer = await session.read("/sheets/submit", {
      uri,
      sheet_values: JSON.stringify(payload),
    });
    if (signal.aborted) {
      return;
    }
    if (!answer) {
      fail();
      return;
    }
    saved(uri, answer);
    later(signal, closeDelay, () => {
      if (frame.isConnected) {
        close();
      }
    });
  };

  const listening = new AbortController();
  window.addEventListener(
    "message",
    (event: MessageEvent) => {
      if (!frame.isConnected) {
        listening.abort();
        return;
      }
      if (!isFrom(frame, event.source)) {
        return;
      }
      const { payload, type } = sheetMessage(event.data);
      if (type === "sheet-loaded" || type === "finish-navigation") {
        status.hidden = true;
      } else if (type === "start-navigation") {
        status.hidden = false;
      } else if (type === "set-title") {
        setTitle(textOf(fieldsOf(payload).title) ?? "");
      } else if (type === "submit-sheet") {
        void submit(fieldsOf(payload));
      } else if (type === "close") {
        close();
      }
    },
    { signal: AbortSignal.any([signal, listening.signal]) }
  );

  const loaded = Promise.withResolvers<null>();
  if (proxied) {
    frame.addEventListener("load", () => loaded.resolve(null), { once: true });
  } else {
    loaded.resolve(null);
  }
  const start = async () => {
    let answered = false;
    await session.read(
      "/sheets/open",
      { action_id: component, uri, values: JSON.stringify(values) },
      {
        onAnswer({ ok, value }) {
          if (ok && isPresent(value)) {
            answered = true;
            field.value = JSON.stringify(value);
          }
        },
      }
    );
    await loaded.promise;
    if (!answered) {
      fail();
    } else if (form.isConnected && !signal.aborted) {
      form.submit();
    }
  };
  void start();
  return [status, frame, form];
};
