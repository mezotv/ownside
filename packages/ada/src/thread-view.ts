import { element } from "@ownside/widget/dom";

import { renderLine } from "./markdown.js";
import { isGrouped, isShown, renderRow, rowClass } from "./message-view.js";
import type { Message } from "./messages.js";
import { createRedaction } from "./redaction.js";
import { createDraft } from "./replies-view.js";
import type { Draft } from "./replies-view.js";
import { isAnswered, senderName } from "./state.js";
import {
  action,
  avatar,
  createSlot,
  hidden,
  setAttribute,
  setText,
  status,
} from "./ui.js";
import type { Ui } from "./ui.js";
import { createCaptions, createUnsent } from "./voice-captions.js";
import { createReading } from "./voice-read.js";
import { createSplash, fadeTurns, stageOf } from "./voice-stage.js";
import type { Stage } from "./voice-stage.js";
import { createVoiceStatus, renderNote } from "./voice-view.js";

const day = 86_400_000;
const nearBottom = 4;
/** How much of the last question stays in view above a long answer. */
const questionHeight = 64;
const shimmerDelay = 1000;

const isAnchor = ({ content, sender }: Message) =>
  content.type !== "presence" && (sender === "user" || sender === "agent");
const dayKey = (time: number) => new Date(time).toDateString();
const dayText = ({ engine, text }: Ui, time: number) => {
  if (dayKey(time) === dayKey(Date.now())) {
    return text("TODAY");
  }
  if (dayKey(time) === dayKey(Date.now() - day)) {
    return text("YESTERDAY");
  }
  return new Intl.DateTimeFormat(engine.context.labels.language, {
    dateStyle: "long",
  }).format(time);
};

interface Row {
  draft: Draft;
  node: HTMLElement;
  update: ReturnType<typeof createSlot>;
}

const questions = new Set<string>(["options_message", "quick_replies"]);

const isIncoming = ({ content, sender }: Message) =>
  sender !== "user" && content.type !== "presence";

interface Unread {
  count: number;
  from?: string | undefined;
  seen: boolean;
}

/** The messages, the notices between them, and the button that leads to the newest one. */
const renderDots = () =>
  element(
    "span",
    { "aria-hidden": "true", class: "dots" },
    element("i"),
    element("i"),
    element("i")
  );

export const createThread = (ui: Ui) => {
  const { engine, scope, text } = ui;
  const { context, state } = engine;
  const { transcript } = context;
  const redact = createRedaction(context.account);
  const rows = new Map<string, Row>();
  const days = new Map<string, HTMLElement>();
  const unread: Unread = { count: 0, seen: true };
  let isFollowing = true;
  let isPinned = false;
  let oldest: string | undefined;
  let newest: string | undefined;

  const { description } = ui.appearance;
  const intro = element(
    "div",
    { class: "intro" },
    avatar(ui, undefined, "large"),
    element("div", { class: "name" }, senderName(context)),
    description ? " " : undefined,
    description
      ? element("div", { class: "detail" }, ...renderLine(description))
      : undefined
  );
  const divider = element("div", { class: "divider" });
  const dividerText = element("p");
  divider.append(
    element("span", { role: "separator" }),
    dividerText,
    element("span", { role: "separator" })
  );
  const outage = element("p", { class: "outage", hidden: true });
  const working = element("div", { class: "working", role: "status" });
  const showWorking = createSlot(working);
  /** A chat without a greeting shows this until somebody writes. */
  const empty = element(
    "div",
    { class: "working empty" },
    hidden(`${senderName(context)} `),
    avatar(ui),
    element(
      "div",
      { "aria-label": text("LOADING_THINKING"), role: "status" },
      element("span", { class: "shimmer" }, text("LOADING_THINKING"))
    )
  );
  const loading = status("", "loading-older");
  const captions = createCaptions(ui, redact);
  const unsent = createUnsent(ui, redact);
  const calling = createVoiceStatus(ui);
  const splash = createSplash(ui);
  const notes = new Map<string, HTMLElement>();
  const end = element("div", { "aria-hidden": "true", class: "end" });
  const log = element(
    "div",
    {
      "aria-label": text("CHAT_MESSAGES_LABEL"),
      "aria-live": "off",
      class: "log",
      role: "log",
      tabindex: 0,
    },
    loading,
    intro,
    outage,
    ...unsent.nodes,
    captions.node,
    working,
    ...calling.nodes,
    end
  );
  loading.removeAttribute("role");
  const jump = action(
    {
      className: "jump",
      icon: "down",
      label: text("SCROLL_TO_LATEST"),
      onClick() {
        if (!unread.seen && divider.isConnected) {
          unread.seen = true;
          divider.scrollIntoView({ block: "start" });
        } else {
          // oxlint-disable-next-line no-use-before-define -- These functions call each other after setup.
          scroll(true);
        }
      },
    },
    element("span", { class: "jump-text" })
  );
  const jumpText = jump.querySelector("span");
  const live = element("div", { class: "sr" });
  const notice = status();
  const node = element("div", { class: "thread" }, log, jump);

  const gap = () => log.scrollHeight - log.scrollTop - log.clientHeight;
  const isScrolled = () => gap() > nearBottom;
  const forgetUnread = () => {
    unread.from = undefined;
    unread.count = 0;
    unread.seen = true;
  };
  /** A long answer stays readable from its start, just below the question. */
  const wantedTop = () => {
    const most = log.scrollHeight - log.clientHeight;
    const last = transcript.all.findLast(isAnchor);
    const row = last?.sender === "user" ? rows.get(last.key)?.node : undefined;
    if (isPinned || !row?.isConnected) {
      return most;
    }
    const offset =
      row.getBoundingClientRect().bottom - log.getBoundingClientRect().top;
    return Math.min(most, log.scrollTop + offset - questionHeight);
  };
  const follow = (smooth: boolean) => {
    const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const top = wantedTop();
    if (top > log.scrollTop) {
      log.scrollTo({
        behavior: smooth && !reduced ? "smooth" : "instant",
        top,
      });
    }
  };
  const scroll = (smooth: boolean) => {
    isFollowing = true;
    isPinned = true;
    follow(smooth);
  };
  const updateJump = () => {
    const isMoving = isFollowing && log.scrollTop < wantedTop() - nearBottom;
    const isAway = isScrolled() && !isMoving;
    const label = text("UNREAD_MESSAGES", { count: unread.count });
    const isUnread = isAway && !unread.seen && unread.count > 0;
    log.classList.toggle("reading", !isFollowing && isScrolled());
    jump.classList.toggle("shown", isAway);
    jump.tabIndex = isAway ? 0 : -1;
    setAttribute(
      jump,
      "aria-label",
      isUnread
        ? text("UNREAD_MESSAGES_JUMP", { label })
        : text("SCROLL_TO_LATEST")
    );
    if (jumpText instanceof HTMLElement) {
      setText(jumpText, isUnread ? label : "");
    }
  };
  log.addEventListener(
    "wheel",
    (event) => {
      if (event.deltaY < 0) {
        isFollowing = false;
      }
    },
    { passive: true }
  );
  const considerFollowing = () => {
    isFollowing = !isScrolled();
  };
  for (const name of ["keydown", "touchmove"]) {
    log.addEventListener(name, considerFollowing, { passive: true });
  }
  log.addEventListener(
    "scroll",
    () => {
      if (!isScrolled()) {
        isFollowing = true;
      }
      if (
        log.scrollTop < 40 &&
        state.older &&
        log.scrollHeight > log.clientHeight
      ) {
        engine.history.older();
      }
      updateJump();
    },
    { passive: true }
  );
  const observer = new ResizeObserver(() => {
    if (isFollowing) {
      follow(true);
    }
    updateJump();
  });
  observer.observe(log);
  observer.observe(captions.node);
  scope.add(() => observer.disconnect());
  const bottom = new IntersectionObserver(
    ([entry]) => {
      if (entry?.isIntersecting && unread.from !== undefined) {
        forgetUnread();
        ui.refresh();
      }
    },
    { root: log }
  );
  bottom.observe(end);
  scope.add(() => bottom.disconnect());

  createReading(ui, (turn) => {
    const message = transcript.all.findLast(
      (item) => item.turn === turn && item.sender !== "user"
    );
    const row = message && rows.get(message.key)?.node;
    const caption = captions.node.querySelector(".helper");
    return row ?? (caption instanceof HTMLElement ? caption : undefined);
  });

  const signatureOf = (message: Message, first: boolean, draft: Draft) =>
    JSON.stringify([
      message.body,
      message.content,
      message.status,
      message.agent,
      first,
      draft.expanded,
      [...draft.chosen],
      state.answers.get(message.key),
      questions.has(message.content.type) && isAnswered(context, message),
      state.reviews.get(message.key),
      state.scores.get(message.key),
      message.content.type === "csat" ? context.surveys : undefined,
      message.content.type === "options_message"
        ? [transcript.all.length, state.outage]
        : undefined,
      message.content.type === "local_notification_permission"
        ? engine.notifications.permission
        : undefined,
    ]);

  const rowOf = (message: Message, first: boolean) => {
    let row = rows.get(message.key);
    if (!row) {
      const element_ = element("div");
      row = {
        draft: createDraft(),
        node: element_,
        update: createSlot(element_),
      };
      rows.set(message.key, row);
      observer.observe(row.node);
    }
    const { draft, node: place, update } = row;
    place.className = rowClass({ first, message });
    update(signatureOf(message, first, draft), () =>
      renderRow(ui, { draft, first, message, redact })
    );
    return place;
  };
  const dayOf = (message: Message) => {
    const key = dayKey(message.time);
    const place = days.get(key) ?? element("p", { class: "day" });
    days.set(key, place);
    setText(place, dayText(ui, message.time));
    return place;
  };

  const isInView = (place: HTMLElement) => {
    const { bottom: low, top: high } = log.getBoundingClientRect();
    const { bottom: rowLow, top: rowHigh } = place.getBoundingClientRect();
    return low > high && rowLow > high && rowHigh < low;
  };
  /** Mark the first new message that is out of sight. */
  const countUnread = (messages: readonly Message[]) => {
    const before = newest;
    newest = messages.at(-1)?.key;
    if (newest === undefined || newest === before) {
      return;
    }
    const start = messages.findIndex(({ key }) => key === before) + 1;
    const news = before === undefined ? [] : messages.slice(start);
    if (news.some(({ sender }) => sender === "user")) {
      isFollowing = true;
      isPinned = false;
    }
    if (unread.from === undefined && state.opened) {
      const first = news.find(isIncoming);
      const row = first && rows.get(first.key);
      if (first && row && !isInView(row.node)) {
        unread.from = first.key;
        unread.seen = false;
      }
    }
    const from = messages.findIndex(({ key }) => key === unread.from);
    unread.count =
      from === -1 ? 0 : messages.slice(from).filter(isIncoming).length;
  };

  /** The lines about calls that belong below a message. */
  const notesAfter = (key?: string) =>
    state.voiceNotes
      .filter(({ after }) => after === key)
      .map((note) => {
        const place = notes.get(note.id) ?? renderNote(ui, note);
        notes.set(note.id, place);
        return place;
      });
  const nodesOf = ({ isCall, messages, showsIntro, showsSplash }: Stage) => {
    const nodes: Node[] = [loading];
    if (showsIntro) {
      nodes.push(intro);
    }
    if (showsSplash) {
      nodes.push(splash);
    }
    if (!isCall) {
      nodes.push(...notesAfter());
    }
    const isWaiting = !state.live && !state.ended && state.outage !== "down";
    if (messages.length === 0 && !isCall && isWaiting) {
      nodes.push(empty);
    }
    const seenDays = new Set<string>();
    let before: Message | undefined;
    for (const message of messages) {
      const key = dayKey(message.time);
      const isNewDay = !seenDays.has(key);
      seenDays.add(key);
      if (isNewDay && !isCall) {
        nodes.push(dayOf(message));
      }
      if (unread.from === message.key && !isCall) {
        nodes.push(divider);
      }
      const first = isNewDay || !isGrouped(message, before);
      nodes.push(rowOf(message, first));
      if (!isCall) {
        nodes.push(...notesAfter(message.key));
      }
      before = message;
    }
    return nodes;
  };
  /** Take away what no longer belongs in the list. */
  const prune = (nodes: readonly Node[]) => {
    const kept = new Set(nodes);
    for (const [key, { node: place }] of rows) {
      if (!kept.has(place)) {
        place.remove();
        observer.unobserve(place);
        if (!transcript.all.some((message) => message.key === key)) {
          rows.delete(key);
        }
      }
    }
    for (const [key, place] of notes) {
      if (!state.voiceNotes.some(({ id }) => id === key)) {
        notes.delete(key);
      }
      if (!kept.has(place)) {
        place.remove();
      }
    }
    for (const place of [...days.values(), divider, empty, intro, splash]) {
      if (!kept.has(place)) {
        place.remove();
      }
    }
  };
  const showRows = (stage: Stage) => {
    const nodes = nodesOf(stage);
    prune(nodes);
    // Frames load again when they move, so rows in their place stay untouched.
    let next: ChildNode | null = log.firstChild;
    for (const place of nodes) {
      if (place === next) {
        next = next.nextSibling;
      } else if (next) {
        next.before(place);
      } else {
        log.append(place);
      }
    }
  };

  let since = 0;
  const showProgress = ({ isBare, isCall, messages }: Stage) => {
    const last = messages.at(-1);
    const isAsked =
      last?.sender === "user" && last.status !== "failed" && !state.ended;
    const isWaiting =
      state.outage !== "down" && !state.live && (isAsked || state.generating);
    const isThinking = isCall
      ? !isBare && state.voice?.awaiting === true
      : isWaiting;
    const isTyping = !isCall && !isThinking && state.typing.size > 0;
    const agent = isTyping ? state.agents.at(-1) : undefined;
    let kind = isTyping ? "typing" : "";
    if (isThinking) {
      kind = "thinking";
    }
    if (kind !== working.dataset.kind) {
      since = Date.now();
      working.dataset.kind = kind;
      if (kind === "thinking") {
        scope.timeout(() => ui.refresh(), shimmerDelay);
      }
    }
    const isLong =
      kind === "thinking" &&
      (isCall || Date.now() - since >= shimmerDelay - 20);
    showWorking(JSON.stringify([kind, isLong, agent]), () => {
      if (!kind) {
        return [];
      }
      const label = text(isThinking ? "LOADING_THINKING" : "AGENT_IS_TYPING");
      return [
        isThinking ? hidden(`${senderName(context)} `) : undefined,
        avatar(ui, agent),
        isLong
          ? element("span", { class: "shimmer" }, label)
          : element("span", { class: "progress" }, renderDots(), hidden(label)),
      ];
    });
  };

  let hasTurn = false;
  return {
    /** Something was said in the call. */
    get hasTurn() {
      return hasTurn;
    },
    live,
    log,
    node,
    notice,
    /** Show the newest messages when the chat opens. */
    reveal() {
      forgetUnread();
      ui.refresh();
      scroll(false);
    },
    update() {
      const messages = transcript.all.filter((message) => isShown(ui, message));
      const stage = stageOf(ui, messages);
      const [top] = messages;
      const isOlder =
        top !== undefined && oldest !== undefined && top.cursor < oldest;
      const height = log.scrollHeight;
      const hadNews = newest !== messages.at(-1)?.key;
      ({ hasTurn } = stage);
      showRows(stage);
      if (stage.isCall) {
        forgetUnread();
      } else if (hadNews) {
        countUnread(messages);
        showRows(stage);
      }
      oldest = top?.cursor;
      const count =
        unread.from === undefined
          ? ""
          : text(
              unread.count === 1
                ? "UNREAD_DIVIDER_SINGULAR"
                : "UNREAD_DIVIDER_PLURAL",
              { count: unread.count }
            );
      setText(dividerText, count);
      setText(notice, count);
      setText(live, state.announcement);
      setText(loading, state.loadingOlder ? text("MESSAGES_ARE_LOADING") : "");
      setText(outage, text("DEFAULT_OUTAGE_MESSAGE"));
      outage.hidden = state.outage !== "down" || messages.length === 0;
      captions.update(stage);
      unsent.update(stage);
      calling.update();
      log.classList.toggle("stage", stage.isCall);
      log.classList.toggle("bare", stage.isBare);
      fadeTurns(stage, ({ key }) => rows.get(key)?.node);
      showProgress(stage);
      if (isOlder) {
        log.scrollTop += log.scrollHeight - height;
      } else if (isFollowing && log.isConnected) {
        follow(hadNews && state.opened);
      }
      updateJump();
    },
  };
};
export type Thread = ReturnType<typeof createThread>;
