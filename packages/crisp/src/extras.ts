import type { Value } from "@ownside/core/values";
import type { Chat } from "@ownside/widget/chat";

import type { CrispLabels } from "./labels.js";
import { listAnimations } from "./lookups.js";
import type { Lookups } from "./lookups.js";
import type { Prompts } from "./prompts.js";
import { canRecord, createVoice } from "./recorder.js";
import { channelLinks } from "./settings.js";
import type { Website } from "./settings.js";
import { openGifSheet } from "./sheets.js";
import type { HelpdeskSheet, SheetHost } from "./sheets.js";
import { addEmoji } from "./tools.js";
import type { Upload } from "./uploads.js";
import type { Wire } from "./wire.js";

export interface ExtrasHost {
  chat: Chat;
  current: () => string;
  helpSheet: HelpdeskSheet;
  labels: CrispLabels;
  lookup: Lookups;
  onFiles: (files: readonly File[]) => void;
  openAnswers: () => void;
  openHelpdesk: () => void;
  prompts: Prompts;
  send: (type: string, content: Value) => void;
  sheetHost: SheetHost;
  siteUrl: () => string | undefined;
  upload: Upload;
  website: Website;
  wire: Wire;
}

interface LateTools {
  voice?: HTMLElement;
}
const addVoice = (host: ExtrasHost) => {
  const { chat, current, labels, send, upload, wire } = host;
  const tools: LateTools = {};
  const voice = createVoice(wire.scope, {
    async onDone(file, duration) {
      try {
        const { type, url } = await upload(current(), file);
        send("audio", { duration, type, url });
      } catch {
        chat.setNotice(labels.uploadFailed);
      }
    },
    onState(recording) {
      const label = recording ? labels.recordStop : labels.recordStart;
      tools.voice?.setAttribute("aria-label", label);
      tools.voice?.setAttribute("aria-pressed", String(recording));
    },
  });
  tools.voice = chat.composer.addTool(labels.recordStart, "🎤", voice.toggle);
};

const addTools = (host: ExtrasHost) => {
  const { chat, labels, lookup, send, website } = host;
  const { flag } = website;
  chat.composer.setAttachVisible(flag.file_transfer);
  addEmoji(chat, labels.emoji);
  chat.composer.addTool(labels.gif, "GIF", () =>
    openGifSheet(
      host.sheetHost,
      (query) => listAnimations(lookup, query),
      ({ type, url }) => send("animation", { type, url })
    )
  );
  if (flag.audio_record && canRecord()) {
    addVoice(host);
  }
  if (host.siteUrl() && flag.helpdesk_link) {
    chat.composer.addTool(labels.helpdesk, "?", host.openHelpdesk);
  }
  if (flag.overlay_search) {
    chat.composer.addTool(labels.answerFrom, "✦", host.openAnswers);
  }
};

const addChannels = ({ labels, prompts, website, wire }: ExtrasHost) => {
  const links = channelLinks(website, wire.session.hash);
  if (links.length) {
    prompts.set(wire.session.id, "channels", {
      actions: links.map(({ id, url }) => ({
        id,
        label: labels.channels[id] ?? id,
        url,
      })),
      time: 1,
    });
  }
};

/** Open help articles in the chat and accept pasted files. */
const addListeners = (host: ExtrasHost) => {
  const { root } = host.chat.host;
  root.addEventListener("click", (event) => {
    const link =
      event.target instanceof Element ? event.target.closest("a") : null;
    const base = host.siteUrl();
    if (!link || !base || !link.href.startsWith(base)) {
      return;
    }
    const [slug, kind, locale] = link.pathname
      .split("/")
      .filter(Boolean)
      .toReversed();
    if (kind === "article" && slug && locale) {
      event.preventDefault();
      host.helpSheet.showArticle({ locale, slug, title: link.textContent });
    }
  });
  root.addEventListener("paste", (event) => {
    const files =
      event instanceof ClipboardEvent
        ? [...(event.clipboardData?.files ?? [])]
        : [];
    if (files.length && host.website.flag.file_transfer) {
      event.preventDefault();
      host.onFiles(files);
    }
  });
};

/** Everything around the text box: tools, contact links and shortcuts. */
export const addExtras = (host: ExtrasHost) => {
  addTools(host);
  addChannels(host);
  addListeners(host);
};
