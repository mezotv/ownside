import { element } from "@ownside/widget/dom";
import type { Child } from "@ownside/widget/dom";
import { deepActiveElement } from "@ownside/widget/focus";

import { queueText } from "./announcements.js";
import { captureTexts } from "./capture-view.js";
import { createCountdown, leftText } from "./countdown.js";
import { acceptOf } from "./file-rules.js";
import { icon } from "./icons.js";
import { openList, renderList } from "./list-view.js";
import { limitOf, needsReply, shownLimit } from "./state.js";
import type { Attachment } from "./state.js";
import { thumbnailOf } from "./thumbnail.js";
import { action, createSlot, setAttribute, setText, status } from "./ui.js";
import type { Ui } from "./ui.js";
import { createVoiceControls } from "./voice-controls.js";

const countdownStart = 50;

type Mode = "capture" | "closed" | "ended" | "list" | "secret" | "text";
type Field = HTMLInputElement | HTMLTextAreaElement;

const modeOf = (ui: Ui): Mode => {
  const { state } = ui.engine;
  const isEnded = state.ended || state.survey?.stage === "thanks";
  if (isEnded && !state.live) {
    return "ended";
  }
  if (openList(ui)) {
    return "list";
  }
  if (needsReply(ui.engine.context)) {
    return "closed";
  }
  if (state.capture) {
    return "capture";
  }
  return state.secret ? "secret" : "text";
};

/** Everything below the messages: the field, files, questions and the queue. */
export const createComposer = (ui: Ui) => {
  const { engine, text, tooltip } = ui;
  const { state } = engine;
  const chosen = new Set<number>();
  let mode: Mode = "text";
  let question = "";
  let isEdited = false;

  const limitId = "message-limit";
  const errorId = "capture-error";
  const area = element("textarea", {
    "aria-describedby": limitId,
    "data-focus": "message",
    rows: 1,
  });
  const line = element("input", {
    "aria-describedby": `${limitId} ${errorId}`,
    "data-1p-ignore": true,
    "data-focus": "message",
    type: "text",
  });
  const start = element("div", { class: "start" });
  const label = element("label", { class: "label" });
  const files = element("div", { class: "files" });
  const limit = element("span", { class: "sr", id: limitId });
  const reached = status();
  const countdown = createCountdown(reached, text, [countdownStart, 10, 0]);
  /** The same for everyone who looks at the field. */
  const remaining = element("span", { class: "left" });
  const uploading = status();
  const error = element("span", { class: "problem shown", id: errorId });
  const hint = element("span", { class: "hint" });
  const skip = element("div", { class: "after" });
  const notices = [status(), status()];
  const list = element("div", { class: "list" });
  const input = element("input", { hidden: true, type: "file" });
  const showStart = createSlot(start);
  const showFiles = createSlot(files);
  const showSkip = createSlot(skip);
  const showList = createSlot(list);

  const offersSecret = engine.context.account.features.secretMessage === true;
  const isSingle = () => mode === "capture" || mode === "secret";
  const current = (): Field => (isSingle() ? line : area);
  const isBlocked = () =>
    state.activating || state.uploading || state.outage === "down";
  const canSend = () => {
    const value = current().value.trim();
    const isReady = state.attachments.length > 0 && !engine.files.uploading;
    return (
      (value !== "" || (isReady && mode === "text")) &&
      !engine.files.uploading &&
      !isBlocked() &&
      value.length <= limitOf(state)
    );
  };
  const submit = async () => {
    if (!canSend()) {
      return;
    }
    const field = current();
    const value = field.value.trim();
    if (mode === "capture") {
      // The service checks the answer, so the text stays until it is accepted.
      await engine.sending.sendText(value);
      return;
    }
    field.value = "";
    ui.refresh();
    const sent =
      state.attachments.length > 0 && (await engine.files.submit(value));
    if (!sent && value) {
      await engine.sending.sendText(value);
    }
  };
  const send = action({
    className: "send",
    icon: "send",
    onClick: () => submit(),
  });
  tooltip.watch(send);
  const calls = createVoiceControls(ui, () =>
    current().focus({ preventScroll: true })
  );
  const entry = element(
    "div",
    { class: "entry" },
    area,
    files,
    send,
    calls.start
  );
  const restart = action(
    {
      className: "button primary",
      onClick: () => engine.startAgain(),
    },
    text("START_NEW_CHAT")
  );
  const thanks = element("span", { class: "detail" });
  const form = element(
    "div",
    { class: "form-row" },
    start,
    label,
    entry,
    limit,
    remaining,
    uploading,
    reached,
    calls.node,
    error,
    hint,
    skip
  );
  const node = element("div", { class: "composer" });
  /** The buttons of a call make room for the field while it is used. */
  const updateCalls = () => {
    const field = current();
    const isFocused = deepActiveElement() === field;
    send.hidden = calls.update(field.value, isFocused, mode === "text");
  };

  input.addEventListener("change", () => {
    engine.files.choose([...(input.files ?? [])]);
    input.value = "";
  });
  const edited = (value: string) => {
    engine.handoff.typed(value);
    engine.voice.interrupt();
    calls.fold();
    state.captureInvalid = false;
    isEdited = true;
    ui.refresh();
  };
  for (const field of [area, line]) {
    field.addEventListener("input", () => edited(field.value));
    field.addEventListener("focus", updateCalls);
    field.addEventListener("blur", updateCalls);
    field.addEventListener("keydown", (event) => {
      if (
        event instanceof KeyboardEvent &&
        event.key === "Enter" &&
        !event.shiftKey &&
        !event.isComposing
      ) {
        event.preventDefault();
        submit();
      }
    });
  }
  area.addEventListener("paste", (event) => {
    const pasted = [...(event.clipboardData?.files ?? [])];
    // oxlint-disable-next-line no-use-before-define -- These functions call each other after setup.
    if (pasted.length > 0 && canAttach()) {
      event.preventDefault();
      engine.files.choose(pasted);
    }
  });

  const hasFiles = () => mode === "text" && engine.files.rules !== undefined;
  const canAttach = () =>
    hasFiles() &&
    !isBlocked() &&
    state.conversation !== undefined &&
    (state.live || !engine.files.uploading);

  const renderQueue = (): Child[] => {
    const { queue, queueCancel } = state;
    const cancelLabel = {
      busy: "CANCELLING",
      failed: "RETRY_BUTTON",
      hidden: "CANCEL",
      ready: "CANCEL",
    } as const;
    const isCancellable = queueCancel !== "hidden" && state.retry === undefined;
    return [
      element(
        "div",
        { class: "queue", role: "status" },
        element(
          "div",
          { class: "queue-text" },
          element("span", { class: "strong" }, text("WAITING_FOR_AN_AGENT")),
          " ",
          element(
            "span",
            { class: "detail" },
            queueText(engine.context, queue?.amount, queue?.unit)
          )
        ),
        isCancellable
          ? action(
              {
                className: "button plain",
                disabled: queueCancel === "busy",
                focus: "cancel-queue",
                onClick: () => engine.handoff.cancel(),
              },
              text(cancelLabel[queueCancel])
            )
          : undefined
      ),
    ];
  };
  const renderAttach = (): Child[] => {
    const { rules } = engine.files;
    const children: Child[] = [];
    if (hasFiles() && rules) {
      input.accept = acceptOf(rules);
      input.multiple = rules.limit > 1;
      const isImage = rules.imageOnly && !rules.pdf;
      children.push(
        tooltip.watch(
          action({
            className: "attach",
            disabled: !canAttach(),
            focus: "attach",
            icon: "attach",
            label: text(isImage ? "ATTACH_IMAGE" : "ATTACH_FILE"),
            onClick: () => input.click(),
          })
        )
      );
    }
    if (offersSecret) {
      children.push(
        tooltip.watch(
          action({
            className: "attach",
            disabled: isBlocked(),
            focus: "secret",
            icon: state.secret ? "unlock" : "lock",
            label: text(
              state.secret ? "SECRET_MESSAGE_DISABLE" : "SECRET_MESSAGE_ENABLE"
            ),
            onClick() {
              state.secret = !state.secret;
              ui.refresh();
              current().focus();
            },
          })
        )
      );
    }
    return children;
  };
  /** Several files share one button, which opens the list of them. */
  const renderCount = () => {
    const count = state.attachments.length;
    return action(
      {
        className: "attachment",
        expanded: state.attachmentsShown,
        focus: "attachments",
        onClick() {
          state.attachmentsShown = true;
          ui.refresh();
        },
      },
      icon("document"),
      text("N_ATTACHMENTS", { count })
    );
  };
  const renderFile = (item: Attachment) =>
    element(
      "span",
      { class: item.url ? "attachment" : "attachment waiting" },
      thumbnailOf(item, () => icon(item.preview ? "attach" : "document")),
      element("span", { class: "attachment-name" }, item.name),
      action({
        className: "remove",
        focus: `remove-${item.id}`,
        icon: "close",
        label: text(engine.files.rules?.pdf ? "REMOVE_FILE" : "REMOVE_IMAGE"),
        onClick: () => {
          engine.files.remove(item.id);
          current().focus();
        },
      })
    );

  /** Two places take turns, so that a repeated notice is read again. */
  let turn = 1;
  let notice = "";
  const announceFile = () => {
    const { attachmentNotice } = state;
    const next = attachmentNotice
      ? text(attachmentNotice.key, attachmentNotice.values)
      : "";
    if (next === notice) {
      return;
    }
    notice = next;
    for (const [index, place] of notices.entries()) {
      setText(place, index === turn ? next : "");
    }
    turn = 1 - turn;
  };

  /** One of the two fields is on the page. */
  const placeField = () => {
    const field = current();
    const other = field === area ? line : area;
    if (other.isConnected || !field.isConnected) {
      const hadFocus = deepActiveElement() === other;
      line.value = "";
      other.remove();
      entry.prepend(field);
      if (hadFocus) {
        field.focus();
      }
    }
  };
  type Texts = ReturnType<typeof captureTexts> | undefined;
  const nameField = (texts: Texts) => {
    const field = current();
    line.type = mode === "secret" ? "password" : "text";
    const placeholder = {
      capture: "",
      secret: text("SECRET_MESSAGE_PLACEHOLDER"),
      text: text("MESSAGE_INPUT_PLACEHOLDER"),
    };
    const shown = isSingle()
      ? placeholder[mode === "secret" ? "secret" : "capture"]
      : placeholder.text;
    setAttribute(field, "placeholder", shown || undefined);
    setAttribute(
      field,
      "aria-label",
      texts?.label ??
        (mode === "secret"
          ? text("SECRET_MESSAGE_FIELD_LABEL", { placeholder: shown })
          : shown)
    );
  };
  /** Say what is wrong with an answer that was refused. */
  const markField = (texts: Texts) => {
    const field = current();
    const isRefused =
      state.captureInvalid || (state.capture?.error !== undefined && !isEdited);
    const problem = isRefused ? (texts?.error ?? "") : "";
    setAttribute(field, "aria-invalid", problem ? "true" : undefined);
    setText(error, problem);
    setText(hint, problem ? "" : (texts?.hint ?? ""));
    entry.classList.toggle("invalid", problem !== "");
  };
  const updateField = () => {
    placeField();
    const field = current();
    const { capture } = state;
    const texts = capture && captureTexts(ui, capture);
    nameField(texts);
    markField(texts);
    setAttribute(field, "autocomplete", texts?.complete ?? "off");
    setAttribute(field, "inputmode", texts?.keyboard);
    setAttribute(field, "maxlength", String(limitOf(state)));
    setText(label, texts?.label ?? "");
    label.hidden = !texts;
    setAttribute(send, "aria-label", text(texts ? "SEND" : "SEND_MESSAGE"));
    showSkip(JSON.stringify([capture?.optional, capture?.dataId]), () => {
      const title = capture?.optional
        ? text("SKIP_CAPTURE")
        : capture?.cancelLabel;
      const target = capture?.cancelId;
      return title && target
        ? [
            action(
              {
                className: "button plain",
                onClick: () => engine.sending.trigger(title, target),
              },
              title
            ),
          ]
        : [];
    });
    send.disabled = !canSend();
    entry.classList.toggle("filled", !send.disabled);
  };

  const updateForm = () => {
    const isQueued = state.pending && !state.live;
    start.className = isQueued ? "start wide" : "start";
    if (hasFiles() !== input.isConnected) {
      if (input.isConnected) {
        input.remove();
      } else {
        start.after(input);
      }
    }
    showStart(
      JSON.stringify([
        isQueued,
        state.queue,
        state.queueCancel,
        state.retry,
        mode,
        engine.files.rules,
        canAttach(),
        isBlocked(),
      ]),
      isQueued ? renderQueue : renderAttach
    );
    showFiles(
      JSON.stringify(
        mode === "text"
          ? [
              state.attachments.map(({ id, url }) => [id, url]),
              state.attachmentsShown,
            ]
          : []
      ),
      () => {
        if (mode !== "text") {
          return [];
        }
        return state.attachments.length > 1
          ? [renderCount()]
          : state.attachments.map(renderFile);
      }
    );
    form.classList.toggle("with-files", files.childElementCount > 0);
    updateField();
    updateCalls();
    const count = shownLimit(state);
    setText(limit, text("MAX_CHARACTER_COUNT", { maxCharCount: count }));
    const { length } = current().value;
    countdown(length, limitOf(state));
    const left = Math.max(0, limitOf(state) - length);
    setText(remaining, left <= countdownStart ? leftText(text, left) : "");
    setText(uploading, state.uploading ? text("UPLOADING_FILE") : "");
    entry.classList.toggle("busy", state.uploading);
  };

  const showParts = createSlot(node);
  return {
    canAttach,
    focus: () => {
      const target =
        node.querySelector<HTMLElement>("textarea,input:not([type=file])") ??
        node.querySelector<HTMLElement>("button:not(:disabled)");
      target?.focus({ preventScroll: true });
    },
    node,
    setText(value: string) {
      current().value = value;
      ui.refresh();
    },
    get text() {
      return area.value;
    },
    update() {
      const open = openList(ui);
      const nextQuestion = open?.message.key ?? state.capture?.dataId ?? "";
      const isNewQuestion = nextQuestion !== question;
      if (isNewQuestion) {
        question = nextQuestion;
        chosen.clear();
        isEdited = false;
        line.value = "";
      }
      mode = modeOf(ui);
      const kind = {
        capture: "form",
        closed: "closed",
        ended: "ended",
        list: "list",
        secret: "form",
        text: "form",
      }[mode];
      const hadFocus = node.contains(deepActiveElement());
      const isNew = showParts(kind, () => {
        const parts = new Map<string, Child[]>([
          ["ended", [thanks, restart]],
          ["form", [form, ...notices, calls.timer]],
          ["list", [list, ...notices]],
        ]);
        return parts.get(kind) ?? notices;
      });
      node.dataset.kind = kind;
      if (kind === "ended") {
        const isThanking = state.survey?.stage === "thanks";
        restart.disabled = isThanking;
        setText(thanks, isThanking ? text("THANKS!") : "");
      } else if (open && mode === "list") {
        showList(JSON.stringify([open.message.key, [...chosen]]), () =>
          renderList(ui, open, chosen)
        );
      } else if (kind === "form") {
        updateForm();
      }
      announceFile();
      const isAsked = isNewQuestion && mode === "capture";
      const canFocus = state.opened && document.hasFocus();
      if ((isNew && hadFocus && kind !== "ended") || (isAsked && canFocus)) {
        this.focus();
      }
    },
  };
};
export type Composer = ReturnType<typeof createComposer>;
