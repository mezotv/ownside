import { exposeGlobal } from "@ownside/core/client";
import { fieldsOf, parseFields, textOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import type { Report } from "./diagnostics.js";
import type { Environment } from "./environment.js";
import type { Identity } from "./identity.js";
import { serialize } from "./payload.js";
import { isUuid, kinds, sources } from "./tokens.js";

interface NativeHost extends Window {
  JSBridge?: Partial<Record<string, (value?: string) => void>>;
  WebJSBridge?: { setSRID: (id: string) => void };
  webkit?: {
    messageHandlers?: Partial<
      Record<string, { postMessage: (message: Fields) => void }>
    >;
  };
}

/** Exchange the click ID and the visitor cookie with the browser inside the Snapchat app. */
export const connectApp = (
  signal: AbortSignal,
  page: Environment,
  identity: Identity,
  onClickId: () => void,
  report: Report
) => {
  const host: NativeHost = window;
  const remember = (id: string, source: number) => {
    if (isUuid(id)) {
      identity.remember({ id, kind: kinds.click, source });
      onClickId();
    }
    return isUuid(id);
  };
  const call = (name: string, value: string | undefined, message: Fields) => {
    try {
      if (page.app === 1) {
        host.JSBridge?.[name]?.(...(value === undefined ? [] : [value]));
      } else {
        host.webkit?.messageHandlers?.[name]?.postMessage(message);
      }
    } catch {
      // Older app versions reject calls they do not know.
    }
  };
  const visitor = identity.id(kinds.cookie);
  if (page.app) {
    const restore = exposeGlobal(host, "WebJSBridge", {
      setSRID: (id) => {
        if (!remember(id, sources.app)) {
          report("NCIDV");
        }
      },
    });
    signal.addEventListener("abort", restore, { once: true });
    call("getSRID", undefined, { placeholder: "placeholder" });
    call("onCookieId", visitor, { firstPartyCookie: visitor });
  }
  window.addEventListener(
    "message",
    ({ origin, ports: [port] }) => {
      if (!port || !origin.startsWith("android-app://www.snapchat.com")) {
        return;
      }
      port.addEventListener(
        "message",
        ({ data }: MessageEvent<string>) => {
          const id = textOf(fieldsOf(parseFields(data)?.A).a);
          if (id && remember(id, sources.android)) {
            port.postMessage(serialize({ a: page.address(), b: 2 }));
          } else {
            report("NPMU");
          }
        },
        { signal }
      );
      port.start();
      signal.addEventListener("abort", () => port.close(), { once: true });
      port.postMessage(
        serialize({ A: { b: visitor }, a: page.address(), b: 3 })
      );
    },
    { signal }
  );
};
