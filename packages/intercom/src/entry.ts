import { later } from "@ownside/core/client";
import { fieldsOf, isFlag, textOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";
import { createComposer } from "@ownside/widget/composer";
import type { Composer } from "@ownside/widget/composer";
import { element } from "@ownside/widget/dom";
import { createHost } from "@ownside/widget/host";
import type { WidgetHost } from "@ownside/widget/host";

import { blocksText } from "./blocks.js";
import {
  authorName,
  continuable,
  idOf,
  orderedConversations,
  partsOf,
} from "./data.js";
import { entryStyles } from "./layout-styles.js";
import type { Loads } from "./loads.js";
import type { Messenger } from "./messenger.js";
import { heightOf } from "./page.js";
import type { Services } from "./services.js";
import { layerOf, themeOf } from "./theme.js";
import { row, viewStyles } from "./ui.js";

const listSource = "entry";
// oxlint-disable-next-line sort-keys -- The page receives the fields in this order.
const hidden: Fields = { state: "hidden", height: 0 };
const tracingDelay = 100;

interface Field {
  card: HTMLElement;
  composer: Composer;
  host: WidgetHost;
}

/** A message field that the page places in its own content. */
export const createEntry = (
  services: Services,
  loads: Loads,
  messenger: Messenger
) => {
  const { data, emit, labels, layout, session, signal } = services;
  let field: Field | undefined;
  let state = hidden;
  let last = "";
  /** The visitor for whom the service said how the field works. */
  let asked: string | undefined;
  /** The field only leads to the messenger. */
  let tapOnly: boolean | undefined;
  let opening: Promise<boolean> | undefined;

  const parent = () => layout.entry();
  const tell = (next: Fields) => {
    const key = JSON.stringify(next);
    if (key !== last && (last || next !== hidden)) {
      last = key;
      state = next;
      emit("entry", next);
    }
  };
  const measure = () => {
    const box = field?.host.root.querySelector(".entry");
    const height = heightOf(box);
    if (height) {
      // oxlint-disable-next-line sort-keys -- The page receives the fields in this order.
      tell({ state: "resting", height });
    }
  };
  const observer = new ResizeObserver(measure);
  /** Tell the service about the visit before the messenger opens. */
  const requestOpen = () => {
    if (!opening) {
      opening = loads.open("/home");
      void loads.prefetch();
      later(signal, tracingDelay, () => {
        session.state.tracing = true;
      });
    }
    return opening;
  };
  const toMessenger = (id?: string, text?: string) => {
    messenger.go({
      view: "conversation",
      ...(id && { id }),
      ...(text && { text }),
    });
  };
  /** Continue a recent conversation, or start one in the messenger. */
  const leave = (text = "") => {
    const recent = text ? undefined : continuable(data);
    if (!recent && !(tapOnly && !messenger.wasOpen)) {
      return false;
    }
    toMessenger(recent && idOf(recent.id), text);
    return true;
  };

  const drawCard = () => {
    if (!field) {
      return;
    }
    const { card } = field;
    const [newest] = orderedConversations(data);
    const wanted = session.state.settings.entry_context_card === true && newest;
    card.replaceChildren();
    card.hidden = !wanted;
    if (wanted) {
      const part = partsOf(newest).at(-1) ?? {};
      card.append(
        row(
          textOf(newest.title) ??
            (authorName(fieldsOf(part.author)) || labels.conversation),
          blocksText(part.blocks),
          () => toMessenger(idOf(newest.id))
        )
      );
    }
    field.composer.setPlaceholder(
      continuable(data) ? labels.continueConversation : labels.placeholder
    );
  };
  const send = async (text: string, files: readonly File[] = []) => {
    await messenger.compose(text, files, requestOpen);
  };
  const remove = () => {
    observer.disconnect();
    field?.host.dispose();
    field = undefined;
  };
  const create = (place: Element) => {
    const { settings } = session.state;
    const host = createHost({
      id: "ownside-intercom-entry",
      parent: place,
      styles: viewStyles + entryStyles,
      theme: themeOf(settings, data.launcher),
      zIndex: layerOf(settings, data.launcher),
    });
    const box = element("div", { class: "entry surface" });
    const card = element("div", { hidden: true });
    box.append(card);
    host.root.append(box);
    const composer = createComposer(box, {
      attachLabel: labels.attach,
      label: labels.message,
      onFiles: (files) => {
        void send("", files);
      },
      onInput(text) {
        if (text.trim()) {
          void requestOpen();
        }
      },
      onSend: (text) => {
        if (tapOnly && !messenger.wasOpen) {
          leave(text);
        } else {
          void send(text);
        }
      },
      placeholder: textOf(settings.composer_placeholder) ?? labels.placeholder,
      sendLabel: labels.send,
    });
    composer.element.addEventListener("focusin", () => {
      if (!composer.value && !leave()) {
        void requestOpen();
      }
    });
    field = { card, composer, host };
    observer.observe(box);
    drawCard();
    if (!data.conversations.size) {
      const list = async () => {
        await loads.conversations(listSource);
        drawCard();
      };
      void list();
    }
  };
  const draw = () => {
    const place = parent();
    if (!place || messenger.isOpen) {
      remove();
      tell(hidden);
      return;
    }
    if (tapOnly === undefined && !opening && !messenger.wasOpen) {
      return;
    }
    if (field?.host.element.parentElement !== place) {
      remove();
      create(place);
    }
    drawCard();
    measure();
  };
  /** Ask whether the visitor can write here before the messenger was open. */
  const ask = async (visitor: string) => {
    const answer = await session.read("/composer_hint");
    if (signal.aborted || asked !== visitor) {
      return;
    }
    const hint = answer?.composer_tap_only;
    if (isFlag(hint)) {
      tapOnly = hint;
    } else {
      void requestOpen();
    }
    draw();
  };
  signal.addEventListener("abort", remove, { once: true });

  return {
    /** Follow the page, the visitor and the messenger. */
    follow() {
      const visitor = idOf(data.user.id);
      if (parent() && asked !== visitor && !messenger.wasOpen) {
        asked = visitor;
        tapOnly = undefined;
        void ask(visitor);
      }
      draw();
    },
    refresh: drawCard,
    get state() {
      return state;
    },
  };
};

export type Entry = ReturnType<typeof createEntry>;
