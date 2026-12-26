import { fieldsOf, isPresent } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import { adSettings, canMeasure } from "./ad-settings.js";
import { decorations } from "./click-bits.js";
import { listClick } from "./click-lists.js";
import type { ListName } from "./click-lists.js";
import { limited } from "./clicks.js";
import { heldWork } from "./consent-changes.js";
import type { Context } from "./context.js";
import type { TagEvent } from "./event.js";
import { pageValue, shareValue } from "./page-values.js";
import type { AppClick, OpenerClick } from "./page-values.js";
import { textOfValue } from "./values.js";

// The pages and apps that may have shown the advertisement.
const openers = [
  "https://www.google.com",
  "https://www.youtube.com",
  "https://m.youtube.com",
];
const setup = { action: "gcl_setup" };

interface AppHandler {
  postMessage: (message: Fields) => void;
}
interface AppHost extends Window {
  webkit?: { messageHandlers?: Record<string, AppHandler | undefined> };
}
interface OpenerHost extends Window {
  opener: Pick<Window, "postMessage"> | null;
}

const readHandlers = ({ webkit }: AppHost) => webkit?.messageHandlers;
/** The bridge of the browser itself. A page may have put its own object in front. */
const appHandlers = (host: AppHost = window) => {
  const own = Object.getOwnPropertyDescriptor(host, "webkit");
  if (own && !own.configurable) {
    return;
  }
  delete host.webkit;
  const handlers = readHandlers(host);
  if (own) {
    Object.defineProperty(host, "webkit", own);
  }
  return handlers;
};

const topPage = (): OpenerHost | undefined => {
  try {
    const { top } = window;
    // Reading the address fails when the page belongs to another site.
    return top?.location.href ? top : undefined;
  } catch {
    return undefined;
  }
};

interface PendingClick {
  decoration: number;
  expires: number;
  id: string;
  list: ListName;
}

/** Ask the app or page that brought the visitor for the click. */
const askPartners = (context: Context, event: TagEvent) => {
  const { signal } = context;
  const { cookies } = adSettings(event);
  const pending: PendingClick[] = [];
  const held = heldWork(context);
  let received: string | undefined;
  /** Store the clicks once the visitor allows it. */
  const store = () => {
    if (canMeasure(context)) {
      for (const { expires, list, ...click } of pending.splice(0)) {
        listClick(list, click, expires);
      }
    }
  };
  const keep = (list: ListName, id: Value, decoration: number) => {
    if (isPresent(id) && id !== "") {
      const expires = Date.now() + limited(cookies).expires * 1000;
      pending.push({ decoration, expires, id: textOfValue(id), list });
      store();
    }
  };
  const askApp = () => {
    const handlers = appHandlers();
    const app = handlers && ["awb", "ytb"].find((name) => handlers[name]);
    const view = handlers?.CWVWebViewMessage;
    const command = view ? "awb" : app;
    if (!command) {
      return;
    }
    const decoration =
      command === "awb" ? decorations.app : decorations.videoApp;
    const answer = pageValue<AppClick>("nb_data");
    answer.set(({ gclid, wbraid }) => {
      keep("gcl_aw", gclid, decoration);
      keep("gcl_gb", wbraid, decoration);
    });
    const isFirst = shareValue("nb_data", answer, signal);
    if (isFirst && view) {
      // A native handler belongs to the app and has no origin.
      // oxlint-disable-next-line unicorn/require-post-message-target-origin
      view.postMessage({ command, payload: setup });
    } else if (isFirst) {
      handlers?.[command]?.postMessage(setup);
    }
  };
  const askOpener = () => {
    const page = topPage();
    if (!page?.opener) {
      return;
    }
    const answered = new AbortController();
    page.addEventListener(
      "message",
      (message) => {
        // SAFETY: fieldsOf checks what the other page has sent.
        const { action, gadSource, gclid } = fieldsOf(message.data as Value);
        if (
          !openers.includes(message.origin) ||
          action !== "gcl_transfer" ||
          !gadSource ||
          !gclid
        ) {
          return;
        }
        received = textOfValue(gclid);
        const shared = pageValue<OpenerClick>("pt_data");
        shared.set({ gadSource, gclid });
        shareValue("pt_data", shared, signal);
        keep("gcl_aw", gclid, decorations.opener);
        message.stopImmediatePropagation();
        answered.abort();
      },
      { signal: AbortSignal.any([signal, answered.signal]) }
    );
    for (const origin of openers) {
      page.opener.postMessage(setup, origin);
    }
  };
  if (canMeasure(context)) {
    askApp();
  } else {
    held.hold(() => {
      askApp();
      store();
      return true;
    });
  }
  askOpener();
  return { received: () => received, store };
};

const partners = new WeakMap<Context, ReturnType<typeof askPartners>>();

/** Ask once per page. Later events store the answers that waited for consent. */
export const meetPartners = (
  context: Context,
  event: TagEvent,
  isOpening: boolean
) => {
  const known = partners.get(context);
  if (known && !isOpening) {
    known.store();
  } else if (!known && isOpening) {
    partners.set(context, askPartners(context, event));
  }
};

/** The click that the opener of this page has passed on. */
export const receivedClick = (context: Context) =>
  partners.get(context)?.received();
