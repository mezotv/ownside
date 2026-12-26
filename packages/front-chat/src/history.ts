import { fieldsOf, listOf, textOf } from "@ownside/core/values";
import { element } from "@ownside/widget/dom";

import { isCurrent, labelsOf } from "./context.js";
import type { Context } from "./context.js";
import { textButton } from "./icons.js";
import { mergeMessages, readMessage } from "./messages.js";
import { redraws } from "./redraw.js";
import type { Part } from "./redraw.js";
import { restart } from "./session.js";
import { emptyThread, refreshed } from "./state.js";
import type { PastConversation } from "./state.js";
import { compactAge } from "./times.js";

/** Load an earlier conversation. It has its own list and changes nothing else. */
export const loadPast = async (context: Context, id: string) => {
  const { api, state } = context;
  if (state.past.loading) {
    return;
  }
  const { older } = state.past;
  state.past = { ...state.past, loading: true };
  const { data, ok } = await api.get(
    `/conversations/${encodeURIComponent(id)}${older === undefined ? "" : `?last_key=${encodeURIComponent(older)}`}`
  );
  const { page } = context.state;
  if (!isCurrent(context, state) || page.name !== "past" || page.id !== id) {
    return;
  }
  const next = textOf(fieldsOf(data).last_key);
  const messages = listOf(data.messages).flatMap(
    (item) => readMessage(item) ?? []
  );
  state.past = {
    loaded: true,
    loading: false,
    messages: ok
      ? mergeMessages(state.past.messages, messages)
      : state.past.messages,
    ...(next && { older: next }),
  };
  context.render();
};
const openPast = async (context: Context, item: PastConversation) => {
  const { state } = context;
  if (item.id === state.conversation) {
    state.page = { name: "main" };
    context.render();
    return;
  }
  state.page = { id: item.id, name: "past" };
  state.past = emptyThread();
  context.render();
  // The original reads the page again after mounting, and when the list fills.
  await loadPast(context, item.id);
  await loadPast(context, item.id);
  if (state.past.messages.length) {
    await loadPast(context, item.id);
  }
};

export const createHistory = (context: Context): Part => {
  const node = element("div", { class: "fc-history" });
  const fill = redraws(node);
  const draw = () => {
    const { conversation, history, page, settings } = context.state;
    const shown = page.name === "history";
    node.hidden = !shown;
    if (!shown) {
      return;
    }
    const rows = history.map((item) => ({
      ...item,
      active: item.id === conversation,
      age: compactAge(item.time),
      name:
        item.inbound && settings?.shows.names === false
          ? (settings.company ?? "")
          : item.sender,
    }));
    fill(rows, () =>
      rows.map((item) => {
        const row = element(
          "button",
          { class: "fc-conversation", type: "button" },
          item.active ? element("span", { class: "fc-dot" }) : null,
          element("span", { class: "fc-sender" }, item.name),
          element("span", { class: "fc-age" }, item.age),
          element("span", { class: "fc-latest" }, item.text)
        );
        row.addEventListener("click", () => {
          void openPast(context, item);
        });
        return row;
      })
    );
  };
  return { draw, node };
};

/** What replaces the composer once a conversation is over. */
export const createEnded = (context: Context): Part => {
  const node = element("footer", { class: "fc-ended" });
  const fill = redraws(node);
  const draw = () => {
    const { page, phase } = context.state;
    const list = page.name === "history";
    const over =
      page.name === "past" || (page.name === "main" && phase === "ended");
    const labels = labelsOf(context);
    const fresh = refreshed(context.state);
    node.hidden = !(list || over);
    fill([list, over, labels.restart, labels.ended, fresh], () => [
      over
        ? element(
            "div",
            { class: "fc-ended-text" },
            fresh ? labels.ended : `${labels.ended}.`
          )
        : null,
      textButton(labels.restart, "fc-start", () => {
        if (list) {
          context.state.restarting = true;
          context.render();
        } else {
          void restart(context, "restart_from_ended_footer");
        }
      }),
    ]);
  };
  return { draw, node };
};
