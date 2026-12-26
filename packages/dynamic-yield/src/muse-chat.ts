import { later } from "@ownside/core/client";
import { fieldsOf, isFields } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";
import { trapFocus } from "@ownside/widget/focus";
import { safeLink } from "@ownside/widget/urls";

import type { Send } from "./commands.js";
import { createMuseApi, generalError, readSlots } from "./muse-api.js";
import type { MuseAnswer, MuseReply, SimilarQuery } from "./muse-api.js";
import { createMuseCrop } from "./muse-crop.js";
import { createMuseInputs } from "./muse-inputs.js";
import { createMuseMessages, shortWait } from "./muse-messages.js";
import { createGallery, lookQuestion, productText } from "./muse-products.js";
import { createQuickView, isOwnPage } from "./muse-quick-view.js";
import { longestQuestion, readMuseSettings } from "./muse-settings.js";
import { createMuseView, onPress } from "./muse-view.js";
import { createMuseWelcome, welcomeStrategy } from "./muse-welcome.js";
import type { Placements } from "./placements.js";
import type { Runtime } from "./runtime.js";
import type { PageContext } from "./site.js";
import { queryValue } from "./urls.js";

const largestPicture = 5 * 1024 * 1024;
const tooLarge =
  "Error: The image size exceeds the limit. Please upload a file smaller than 5MB.";
const openDelay = 200;
const closeDuration = 300;
const galleryPause = 2000;
const welcomeProducts = 16;
const handheld = /Mobi|Android|iPhone|iPad|iPod/iu;
type MuseEvent =
  | "Chat Open"
  | "Engagement"
  | "Message Sent"
  | "Product Click"
  | "Similarity Click"
  | "Visual Search Sent";

const isMobile = () =>
  matchMedia("(max-width: 768px)").matches ||
  handheld.test(navigator.userAgent);
const isPreview = () => Boolean(queryValue("dyIsPreview"));

/** Turn the panel of the older layout with the device, as phones hold it. */
const turnPanel = (panel: HTMLElement) => {
  const { innerHeight, innerWidth } = window;
  const isTurned = screen.orientation.angle !== 0;
  const offset = (innerHeight - innerWidth) / 2;
  panel.style.width = isTurned ? `${innerWidth}px` : "100%";
  panel.style.height = isTurned ? `${innerHeight}px` : "100%";
  panel.style.top = isTurned ? `${-offset}px` : "0";
  panel.style.right = isTurned ? `${offset}px` : "0";
  panel.style.transform = isTurned ? "rotate(90deg)" : "rotate(0deg)";
};

/** What the parts of the chat ask of the conversation. */
interface ChatTasks {
  ask: (question: string) => Promise<void>;
  completeLook: (item: Fields) => Promise<void>;
  findSimilar: (item: Fields) => Promise<void>;
  open: (item: Fields) => void;
  similar: (item: Fields) => void;
}
interface LateTasks {
  tasks?: ChatTasks;
}
export interface ChatOptions {
  context: PageContext | undefined;
  /** What the variation of the campaign sets. */
  given: Fields;
  placements: Pick<Placements, "recommendationWidgetData">;
  send: Send;
}
/** Shopping Muse: a panel in which visitors ask for products. */
export const createMuseChat = (
  runtime: Runtime,
  { context, given, placements, send }: ChatOptions
) => {
  const { data, hooks, nonce, signal } = runtime;
  const settings = readMuseSettings(given);
  const { isNewLayout } = settings;
  const api = createMuseApi(runtime, given, context);
  const view = createMuseView(settings, nonce);
  const { chatScreen, overlay, panel, picker, restart } = view;
  const messages = createMuseMessages(view, settings, signal);
  const usualOverflow = document.body.style.overflow;
  const fail = (error: string) => hooks.onError?.("Shopping Muse", error);

  let isOpen = false;
  let isFirst = true;
  let isWelcome = true;
  let galleries = 0;
  /** The request whose answer may still show. */
  let turn: symbol | undefined;
  let selected: Fields | undefined;

  const report = (...names: MuseEvent[]) => {
    if (!["127.0.0.1", "localhost"].includes(location.hostname)) {
      for (const name of names) {
        send("event", { name: `Shopping Muse ${name}` });
      }
    }
  };
  const pause = (duration: number) => {
    const { promise, resolve } = Promise.withResolvers<boolean>();
    later(signal, duration, () => resolve(true));
    return promise;
  };
  const showScreen = (name: "chat" | "welcome") => {
    isWelcome = name === "welcome";
    chatScreen.classList.toggle("dy-muse-hidden", isWelcome);
    view.welcome.root.classList.toggle("dy-muse-hidden", !isWelcome);
    if (!isWelcome) {
      restart.classList.remove("dy-muse-hidden");
    }
  };
  const showLoader = (duration?: number) => {
    messages.startLoader(duration);
    messages.scroll();
  };
  const begin = () => {
    const mine = Symbol("turn");
    turn = mine;
    return mine;
  };

  // These need the conversation, which in turn needs them.
  const late: LateTasks = {};
  const welcome = createMuseWelcome(view, settings, {
    actions: {
      open: (item) => late.tasks?.open(item),
      similar: (item) => late.tasks?.similar(item),
    },
    ask: (question) => {
      void late.tasks?.ask(question);
    },
    isMobile,
    signal,
  });
  const inputs = createMuseInputs(view, settings, {
    hidesSuggestions: (text) => text.length > 1 && !isMobile(),
    send: (question) => {
      void late.tasks?.ask(question);
    },
    signal,
    suggest: welcome.suggest,
  });
  const quickView = createQuickView(view, settings, {
    added: (item) => {
      void late.tasks?.completeLook(item);
    },
    closed: () => {
      if (selected && isWelcome) {
        void late.tasks?.findSimilar(selected);
      }
      selected = undefined;
    },
    fail,
    nonce,
    signal,
  });
  const parts = {
    addGalleries: async (answer: MuseAnswer, mine: symbol) => {
      for (const [index, widget] of answer.widgets.entries()) {
        if (turn !== mine) {
          return;
        }
        const gallery: HTMLElement = createGallery(widget, {
          actions: { open: parts.open, similar: parts.similar },
          feedId: api.feedId,
          index: galleries,
          loaded: () => {
            messages.stopLoader();
            gallery.classList.remove("dy-muse-hidden");
            messages.scroll();
          },
          settings,
          widgetId: api.widgetId,
        });
        galleries += 1;
        messages.addGallery(gallery);
        showLoader(shortWait);
        if (index < answer.widgets.length - 1) {
          // oxlint-disable-next-line no-await-in-loop -- Rows follow each other slowly.
          await pause(galleryPause);
        }
      }
    },
    async ask(question: string) {
      const mine = begin();
      showScreen("chat");
      inputs.clearCounters();
      inputs.setEnabled(false);
      report("Message Sent", "Engagement");
      messages.addQuestion(question);
      showLoader();
      await parts.show(await api.ask(question), mine);
    },
    /** Offer products that go with one that the visitor just put in the cart. */
    async completeLook(item: Fields) {
      const mine = begin();
      showScreen("chat");
      if (isNewLayout) {
        messages.addText(settings.addedToCart);
      } else {
        messages.addText("").textContent =
          `Great! ${productText(item, "name")} was added to your cart.`;
        showLoader(shortWait);
        await pause(galleryPause);
        messages.addText("How about some items to complete the look?");
      }
      inputs.setEnabled(false);
      showLoader();
      const question = lookQuestion(
        item,
        isNewLayout ? settings.titleField : "name"
      );
      const reply = await api.ask(question.slice(0, longestQuestion));
      await parts.show(reply, mine, false);
    },
    async findSimilar(item: Fields, query?: SimilarQuery) {
      const mine = begin();
      showScreen("chat");
      inputs.clearCounters();
      showLoader();
      const reply = await api.similar(
        query ?? {
          name: productText(item, "name"),
          sku: productText(item, "sku"),
        }
      );
      if ("answer" in reply && reply.answer.assistant) {
        const [first] = reply.answer.widgets;
        if (isNewLayout && !query) {
          first?.slots.unshift({ item, strategy: undefined });
        }
        reply.answer.assistant =
          settings.similarAnswer || reply.answer.assistant;
      }
      await parts.show(reply, mine);
    },
    /** A product was opened. On the first screen, similar ones follow. */
    open(item: Fields) {
      report("Product Click", "Engagement");
      const wantsSimilar = isWelcome && isNewLayout;
      if (settings.isQuickViewOn && isOwnPage(item)) {
        selected = wantsSimilar ? item : undefined;
        void quickView.open(item);
        return;
      }
      if (wantsSimilar) {
        void parts.findSimilar(item);
      }
      const address = safeLink(productText(item, "url"));
      if (address) {
        window.open(address, "_blank");
      }
    },
    async show(reply: MuseReply, mine: symbol, hasText = true) {
      if (signal.aborted || (turn && turn !== mine)) {
        return;
      }
      messages.stopLoader();
      if ("problem" in reply) {
        messages.addText(reply.problem);
      } else if (reply.answer.isSupport) {
        messages.addSupport();
      } else {
        if (hasText && turn === mine) {
          messages.addText(reply.answer.assistant);
          messages.scroll();
        }
        await parts.addGalleries(reply.answer, mine);
      }
      if (turn && turn !== mine) {
        return;
      }
      turn = undefined;
      inputs.setEnabled(true);
      inputs.focusChat();
    },
    similar(item: Fields) {
      report("Similarity Click", "Engagement");
      void parts.findSimilar(item);
    },
    startAgain() {
      turn = undefined;
      galleries = 0;
      inputs.clear();
      inputs.clearCounters();
      inputs.setEnabled(true);
      messages.clear();
      restart.classList.add("dy-muse-hidden");
      welcome.suggest(0, false);
      welcome.suggest(1, false);
      api.forget();
      showScreen("welcome");
    },
  };

  late.tasks = parts;
  const crop = createMuseCrop(view, {
    cancel: () => {
      inputs.setEnabled(true);
      if (messages.isEmpty()) {
        parts.startAgain();
      }
    },
    confirm: (address) => {
      messages.addPicture(address);
      report("Visual Search Sent");
      void parts.findSimilar(
        {},
        { image: address.split(",", 2)[1], name: "", sku: "" }
      );
    },
    fail: (error) => {
      fail(error);
      inputs.setEnabled(true);
      messages.addText(generalError);
    },
    signal,
  });

  const slide = (isShown: boolean) => {
    const axis = isMobile() ? "Y" : "X";
    panel.style.transform = `translate${axis}(${isShown ? "0" : "100%"})`;
  };
  const close = () => {
    if (!isOpen) {
      return;
    }
    isOpen = false;
    turn = undefined;
    document.body.style.overflow = usualOverflow;
    overlay.classList.add("dy-muse-hidden");
    slide(false);
    later(signal, closeDuration, () => {
      if (!isOpen) {
        panel.style.display = "none";
      }
    });
  };
  const loadProducts = () => {
    const widgets = fieldsOf(data.rcom?.widgets);
    placements.recommendationWidgetData(
      welcomeStrategy(widgets, settings.strategy),
      { maxProducts: welcomeProducts },
      (problem, answer) => {
        if (problem) {
          fail(String(problem));
        } else if (!signal.aborted && isFields(answer)) {
          welcome.showProducts(readSlots(answer.slots));
        }
      }
    );
  };

  overlay.addEventListener("click", close);
  for (const button of view.closeButtons) {
    onPress(button, close);
  }
  onPress(restart, parts.startAgain);
  picker.addEventListener("change", () => {
    const file = picker.files?.[0];
    picker.value = "";
    if (!file) {
      return;
    }
    showScreen("chat");
    if (file.size > largestPicture) {
      messages.addText(tooLarge);
      messages.scroll();
      return;
    }
    inputs.setEnabled(false);
    void crop.open(file);
  });
  if (!isNewLayout) {
    window.addEventListener("orientationchange", () => turnPanel(panel), {
      signal,
    });
  }
  const release = trapFocus(panel);
  document.body.append(view.root);
  document.head.append(view.style);
  signal.addEventListener("abort", () => {
    release();
    view.root.remove();
    view.style.remove();
    if (isOpen) {
      document.body.style.overflow = usualOverflow;
    }
  });
  welcome.start();
  if (isNewLayout) {
    loadProducts();
  }

  return {
    /** The page changed under the chat. */
    contextChanged() {
      if (!isPreview()) {
        close();
      }
    },
    isOpen: () => isOpen,
    open() {
      if (isOpen || (isPreview() && window.self !== window.top)) {
        return;
      }
      if (isFirst) {
        isFirst = false;
        if (!isNewLayout) {
          welcome.addQuestions();
        }
      }
      report("Chat Open");
      isOpen = true;
      overlay.classList.remove("dy-muse-hidden");
      panel.style.display = "flex";
      panel.style.transform = "";
      document.body.style.overflow = "hidden";
      later(signal, openDelay, () => {
        if (isOpen) {
          slide(true);
        }
      });
    },
  };
};
export type MuseChat = ReturnType<typeof createMuseChat>;
