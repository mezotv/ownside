import { observeHistory } from "@ownside/core/navigation";
import { eventNode } from "@ownside/replay/dom";

import { aroundCall } from "../hooks.js";
import { kinds } from "../kinds.js";
import type { CreateWatcher, Scope } from "../scope.js";
import { isTrusted, onTrusted, targetId } from "./targets.js";

const media: [feature: string, value: string, query: string][] = [
  ["any-pointer", "coarse", "not screen and (any-pointer: fine)"],
  ["any-pointer", "fine", "only screen and (any-pointer: fine)"],
  ["any-hover", "none", "not screen and (any-hover: hover)"],
  ["any-hover", "hover", "only screen and (any-hover: hover)"],
  ["pointer", "none", "(pointer: none)"],
  ["pointer", "coarse", "(pointer: coarse)"],
  ["pointer", "fine", "(pointer: fine)"],
  [
    "prefers-color-scheme",
    "no-preference",
    "(prefers-color-scheme: no-preference)",
  ],
  ["prefers-color-scheme", "light", "(prefers-color-scheme: light)"],
  ["prefers-color-scheme", "dark", "(prefers-color-scheme: dark)"],
];

const watchMedia = (scope: Scope) => {
  for (const [feature, value, query] of media) {
    const list = scope.view.matchMedia(query);
    const check = () => {
      if (list.matches) {
        scope.record(kinds.media, [feature, value]);
      }
    };
    onTrusted(scope, list, ["change"], check);
    check();
  }
};

const watchNavigation = ({
  cleanup,
  page,
  record,
  scrub,
  signal,
  view,
}: Scope) => {
  const kept = page.settings.keptUrls.flatMap((pattern) => {
    try {
      // Accounts write these expressions for browsers without Unicode mode.
      // oxlint-disable-next-line require-unicode-regexp -- Unicode mode rejects some of them.
      return [new RegExp(pattern)];
    } catch {
      return [];
    }
  });
  let current = view.location.href;
  const checkKept = () => {
    if (kept.some((pattern) => pattern.test(current))) {
      record(kinds.keptUrl, [scrub.strictUrl(current)]);
    }
  };
  const check = () => {
    const { href } = view.location;
    if (href !== current && !signal.aborted) {
      current = href;
      checkKept();
      record(kinds.navigate, [scrub.url(href)]);
    }
  };
  cleanup(
    observeHistory(view.history, () => {
      check();
      // The address can still change when a script takes over the call.
      queueMicrotask(check);
    })
  );
  view.addEventListener("popstate", check, { signal });
  checkKept();
};

const watchDialogs = (scope: Scope) => {
  for (const name of ["print", "alert", "confirm"] as const) {
    aroundCall(
      scope,
      scope.view,
      name,
      () => scope.record(kinds.dialogOpen, [name]),
      () => scope.record(kinds.dialogClosed, [name])
    );
  }
};

/** Events of the page as a whole and of its forms and players. */
export const watchPageEvents: CreateWatcher = (scope) => {
  const { listen, page, record, signal, view } = scope;
  const simple = new Map<string, number>([
    ["pause", kinds.pause],
    ["play", kinds.play],
  ]);
  onTrusted(scope, view, [...simple.keys()], (event) => {
    const id = targetId(scope, event);
    if (id) {
      record(simple.get(event.type) ?? 0, [id]);
    }
  });
  listen(view, ["focus", "blur"], (event) => {
    const id = targetId(scope, event);
    if (eventNode(event) && id) {
      record(event.type === "focus" ? kinds.focus : kinds.blur, [
        id,
        isTrusted(event),
      ]);
    }
  });
  const onPage = (
    type: string,
    kind: number,
    describe: (event: Event) => (boolean | number)[] | undefined = () => []
  ) => {
    view.addEventListener(
      type,
      (event) => {
        const args = isTrusted(event) ? describe(event) : undefined;
        if (args) {
          record(kind, args);
        }
      },
      { passive: true, signal }
    );
  };
  onPage("submit", kinds.submit, (event) => {
    const id = targetId(scope, event);
    // SAFETY: Only a check. Most browsers do not have this field.
    const { agentInvoked } = event as Event & { agentInvoked?: boolean };
    return id ? [id, ...(agentInvoked ? [true] : [])] : undefined;
  });
  onPage("focus", kinds.windowFocus);
  onPage("blur", kinds.windowBlur);
  if (!page.settings.flags.DisableCopyPasteListener) {
    onPage("copy", kinds.copy);
    onPage("paste", kinds.paste);
  }
  watchDialogs(scope);
  record(view.document.hasFocus() ? kinds.windowFocus : kinds.windowBlur, []);
  watchMedia(scope);
  watchNavigation(scope);
};
