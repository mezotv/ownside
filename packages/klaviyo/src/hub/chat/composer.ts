import { fieldsOf } from "@ownside/core/values";
import type { Child } from "@ownside/widget/dom";
import { element } from "@ownside/widget/dom";

import { isMobile } from "../../forms/device.js";
import type { PageContext } from "../context.js";
import { drawIcon } from "../icons.js";
import { box, iconButton, inline, spinner } from "../parts.js";
import type { Conversation } from "./conversation.js";
import type { Attachment } from "./message.js";

const longest = 500;
const largestMegabytes = 5;
const megabyte = 1_048_576;
const lineHeight = 24;
const pictureTypes = ["image/png", "image/jpeg", "image/webp", "image/gif"];
/** Browsers do not know the type of every document. */
const documentTypes = new Map([
  ["csv", "text/csv"],
  [
    "docx",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ],
  ["pdf", "application/pdf"],
  ["txt", "text/plain"],
  ["vcf", "text/vcard"],
  ["xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"],
]);

const isLocked = ({ isClosed, state, ticket }: Conversation) => {
  if (isClosed) {
    return true;
  }
  if (state === "prompt_to_handoff") {
    const { context } = fieldsOf(ticket?.lastMessage);
    return fieldsOf(fieldsOf(context).aiMetadata).isSoftHandoff !== true;
  }
  return [
    "identification",
    "prompt_to_continue",
    "third_party_identification_for_handoff",
  ].includes(state ?? "");
};

/** The file that goes with the next message. */
class Upload {
  attachment: Attachment | undefined;
  isBusy = false;
  readonly node = box("k-contents");
  private address: string | undefined;
  private readonly context: PageContext;
  private readonly conversation: Conversation;
  private readonly onChange: () => void;
  private round = 0;

  constructor(
    context: PageContext,
    conversation: Conversation,
    onChange: () => void
  ) {
    this.context = context;
    this.conversation = conversation;
    this.onChange = onChange;
    context.signal.addEventListener("abort", () => this.release(), {
      once: true,
    });
  }

  get takesDocuments() {
    const { settings } = this.context.hub;
    return settings.section("webChat").documentAttachmentsEnabled === true;
  }
  get accepts() {
    return [
      ...pictureTypes,
      ...(this.takesDocuments
        ? [...documentTypes.keys()].map((name) => `.${name}`)
        : []),
    ].join(",");
  }

  private release() {
    if (this.address) {
      URL.revokeObjectURL(this.address);
      this.address = undefined;
    }
  }

  clear() {
    this.round += 1;
    this.release();
    this.attachment = undefined;
    this.isBusy = false;
    this.node.replaceChildren();
    this.onChange();
  }

  private draw(name: string) {
    const label = this.context.hub.say(
      "customerHub.aria.label.removeAttachment"
    );
    const { address, isBusy } = this;
    const content: Child = address
      ? element("img", { alt: name, class: "k-preview", src: address })
      : box("k-document", inline("small", name, { className: "k-clip" }));
    if (content instanceof HTMLImageElement && address) {
      content.setAttribute("src", address);
    }
    this.node.replaceChildren(
      box(
        "k-row k-gap-12",
        box(
          "k-preview-box",
          content,
          isBusy
            ? box("k-preview-wait", spinner())
            : iconButton("close", label, () => this.clear(), {
                className: "k-preview-remove",
                size: "tiny",
              })
        )
      )
    );
  }

  async take(file: File) {
    const { say, toast } = this.words;
    const isPicture = pictureTypes.includes(file.type);
    const extension = file.name.split(".").at(-1)?.toLowerCase() ?? "";
    const type = this.takesDocuments ? documentTypes.get(extension) : undefined;
    if (!isPicture && !type) {
      toast(
        say(
          this.takesDocuments
            ? "customerHub.chat.unsupportedFileTypeWithDocuments_Qd7Lm"
            : "customerHub.chat.unsupportedFileType"
        )
      );
      return;
    }
    if (file.size > largestMegabytes * megabyte) {
      toast(
        say("customerHub.chat.fileTooLarge_k2Mp4", {
          maxSizeMb: largestMegabytes,
        })
      );
      return;
    }
    this.round += 1;
    const { round } = this;
    if (isPicture) {
      this.address = URL.createObjectURL(file);
    }
    this.isBusy = true;
    this.draw(file.name);
    this.onChange();
    try {
      const attachment = await this.conversation.upload(
        isPicture ? file : new File([file], file.name, { type: type ?? "" })
      );
      if (round === this.round && !this.context.signal.aborted) {
        this.attachment = attachment;
        this.isBusy = false;
        this.draw(file.name);
        this.onChange();
      }
    } catch {
      if (round === this.round && !this.context.signal.aborted) {
        this.clear();
        toast(say("customerHub.chat.uploadFailed"));
      }
    }
  }

  private get words() {
    const { hub } = this.context;
    return {
      say: hub.say,
      toast: (text: string) => hub.toast(text),
    };
  }
}

/** Where the visitor writes. */
export const buildComposer = (
  context: PageContext,
  conversation: Conversation
) => {
  const { hub, signal } = context;
  const { say } = hub;
  const rows = isMobile() ? 6 : 4;
  const text = element("textarea", {
    "aria-label": say("customerHub.aria.label.chatInput"),
    autocomplete: "off",
    class: "kl-hub-chat-input",
    placeholder: say("customerHub.chat.inputPlaceholder"),
    rows: 1,
  });
  const files = element("input", {
    class: "k-file",
    hidden: true,
    type: "file",
  });
  const attach = iconButton(
    "attach",
    say("customerHub.aria.label.uploadAttachment"),
    () => files.click(),
    { size: "small" }
  );
  // Phones with iOS tick when a native switch changes.
  const tick = element("input", {
    "aria-hidden": "true",
    class: "k-tick",
    tabindex: -1,
    type: "checkbox",
  });
  tick.setAttribute("switch", "");
  const send = element(
    "button",
    {
      "aria-label": say("customerHub.aria.label.submitMessage"),
      class: "kl-hub-button kl-hub-button-primary k-submit",
      type: "submit",
    },
    drawIcon("send", 20),
    tick
  );
  const wrapper = box(
    "kl-hub-chat-input-wrapper k-composer",
    text,
    box("k-row k-gap-8 k-composer-actions", attach, send)
  );
  const resize = () => {
    text.style.setProperty("height", "auto");
    const lines = Math.round(text.scrollHeight / lineHeight);
    if (!text.value) {
      wrapper.classList.remove("k-expanded");
    } else if (lines > 1) {
      wrapper.classList.add("k-expanded");
    }
    const height = Math.max(
      lineHeight,
      Math.min(text.scrollHeight, rows * lineHeight)
    );
    text.style.setProperty("height", `${height}px`);
  };
  const update = () => {
    const locked = isLocked(conversation);
    // oxlint-disable-next-line no-use-before-define -- It runs after the setup.
    const { attachment, isBusy: isSending } = upload;
    const { isBusy, isLoading, isThinking } = conversation;
    const rests = isBusy || isLoading || isThinking;
    const isEmpty = !text.value.trim() && !attachment;
    text.toggleAttribute("disabled", locked);
    text.setAttribute("aria-busy", String(rests));
    wrapper.dataset.disabled = String(locked || rests);
    attach.toggleAttribute(
      "disabled",
      locked || rests || isSending || attachment !== undefined
    );
    const isStopped = locked || rests || isSending || isEmpty;
    send.setAttribute("aria-disabled", String(isStopped));
    tick.toggleAttribute("disabled", isStopped);
  };
  const upload = new Upload(context, conversation, () => update());
  files.setAttribute("accept", upload.accepts);
  files.addEventListener("change", () => {
    const [file] = files.files ?? [];
    if (file) {
      void upload.take(file);
      files.value = "";
    }
  });
  const form = element(
    "form",
    { class: "k-stack k-gap-12" },
    upload.node,
    files,
    wrapper
  );
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    if (send.getAttribute("aria-disabled") === "true") {
      return;
    }
    const content = text.value;
    if (content.length > longest) {
      hub.toast(say("customerHub.chat.characterLimit"));
      return;
    }
    const { attachment } = upload;
    void conversation.send({
      attachments: attachment ? [attachment] : [],
      content,
    });
    text.value = "";
    upload.clear();
    resize();
  });
  text.addEventListener("input", () => {
    resize();
    update();
    conversation.noteTyping();
  });
  text.addEventListener("keydown", (event) => {
    if (
      event.key === "Enter" &&
      !event.shiftKey &&
      !event.isComposing &&
      !isMobile()
    ) {
      event.preventDefault();
      form.requestSubmit();
    }
  });
  text.addEventListener("paste", (event) => {
    const [file] = event.clipboardData?.files ?? [];
    if (file && !attach.hasAttribute("disabled")) {
      event.preventDefault();
      void upload.take(file);
    }
  });
  // A click beside the text belongs to the text.
  wrapper.addEventListener("mousedown", (event) => {
    if (event.target === wrapper) {
      event.preventDefault();
      text.focus();
    }
  });
  conversation.changes.listen(signal, update);
  update();
  return box("k-composer-bar kl-hub-surface-content", form);
};
