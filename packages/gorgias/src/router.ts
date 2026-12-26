import type { Fields } from "@ownside/core/values";

import { paths } from "./app.js";
import type { App, OpenView, View } from "./app.js";
import { openArticleView } from "./article-view.js";
import { openChatView } from "./chat-view.js";
import { openEmailView } from "./email-view.js";
import { openFlowView } from "./flow-view.js";
import { openHomeView } from "./home-view.js";
import { openOfflineView } from "./offline-view.js";
import {
  openCancelView,
  openReportView,
  openReturnView,
} from "./order-request-view.js";
import { openOrdersView } from "./orders-view.js";
import { openReportedView } from "./reported-view.js";

const views = new Map<string, OpenView>([
  [paths.article, openArticleView],
  [paths.cancel, openCancelView],
  [paths.chat, openChatView],
  [paths.email, openEmailView],
  [paths.flow, openFlowView],
  [paths.home, openHomeView],
  [paths.offline, openOfflineView],
  [paths.orders, openOrdersView],
  [paths.report, openReportView],
  [paths.reported, openReportedView],
  [paths.returns, openReturnView],
]);

interface Entry {
  path: string;
  state: Fields;
  title?: string;
}
interface Handlers {
  /** Draw the title, input and notices that belong to a page. */
  onDraw: (view: View, previous: string | undefined) => void;
  /** Another page opened. */
  onPage: () => void;
}

/** Remember the pages of the open chat and show the last one. */
export const createRouter = (
  current: () => App,
  signal: AbortSignal,
  { onDraw, onPage }: Handlers,
  pages: ReadonlyMap<string, OpenView> = views
) => {
  const first: Entry = { path: paths.home, state: {} };
  let entries: Entry[] = [first];
  let view: View | undefined;
  let page = new AbortController();
  const here = () => entries.at(-1) ?? first;
  const refresh = () => {
    if (!view || signal.aborted) {
      return;
    }
    here().title = view.title;
    onDraw(
      view,
      entries.length > 1 ? (entries.at(-2)?.title ?? "") : undefined
    );
  };
  const show = () => {
    page.abort();
    const controller = new AbortController();
    page = controller;
    view = undefined;
    const { path, state } = here();
    const open = pages.get(path) ?? openHomeView;
    const opened = open(
      current(),
      state,
      AbortSignal.any([signal, controller.signal])
    );
    // Some pages send the visitor on while they open.
    if (!controller.signal.aborted) {
      view = opened;
      refresh();
    }
  };
  const change = (next: Entry[]) => {
    if (!signal.aborted) {
      entries = next;
      show();
      onPage();
    }
  };
  const replace = (path: string, state: Fields = {}) =>
    change([...entries.slice(0, -1), { path, state }]);
  return {
    back() {
      if (view?.onBack?.()) {
        refresh();
      } else if (entries.length > 1) {
        change(entries.slice(0, -1));
      }
    },
    go(path: string, state: Fields = {}) {
      if (path === here().path) {
        replace(path, state);
      } else {
        change([...entries, { path, state }]);
      }
    },
    home: () => change([{ path: paths.home, state: {} }]),
    get path() {
      return here().path;
    },
    refresh,
    replace,
    show,
    get state() {
      return here().state;
    },
    get view() {
      return view;
    },
  };
};
export type Router = ReturnType<typeof createRouter>;
