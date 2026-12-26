import { fieldsOf, parseFields } from "@ownside/core/values";

import { isCurrent, labelsOf, settleThen } from "./context.js";
import type { Context } from "./context.js";
import { sendMessage, updateMessage } from "./conversation.js";
import { readAttachment } from "./messages.js";
import type { Message } from "./messages.js";
import type { Toast } from "./state.js";
import { longestReply, second, serverOf } from "./wire.js";

const sizeLimit = 25_000_000;
const sizeName = "25MB";
const toastTime = 10 * second;
const xlsx =
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const defaultTypes = [
  "application/pdf",
  "image/gif",
  "image/jpeg",
  "image/jpg",
  "image/png",
  "text/plain",
  "text/csv",
  xlsx,
  "video/mp4",
  "video/quicktime",
  "audio/wav",
  "audio/mpeg",
];
const jpeg = ["ffd8ffe0", "ffd8ffe1", "ffd8ffe2", "ffd8ffe3", "ffd8ffe8"];
/** How the bytes of each type start. MP4 names its type after a length. */
const starts = new Map([
  ["application/pdf", ["25504446"]],
  ["image/gif", ["47494638"]],
  ["image/jpeg", jpeg],
  ["image/jpg", jpeg],
  ["image/png", ["89504e47"]],
  ["video/mp4", ["66747970"]],
  ["video/quicktime", ["66747970"]],
  ["audio/wav", ["52494646"]],
  [xlsx, ["504b0304"]],
  ["audio/mpeg", ["494433", "fffa", "fffb", "fff2", "fff3", "ffe2", "ffe3"]],
]);

export const allowedTypes = (context: Context) =>
  context.state.settings?.mimeTypes ?? defaultTypes;

export const matchesType = (bytes: Uint8Array, type: string) => {
  const known = starts.get(type);
  if (!known) {
    return true;
  }
  const text = Array.from(bytes.slice(0, 8), (byte) =>
    byte.toString(16).padStart(2, "0")
  ).join("");
  return known.some(
    (start) => text.startsWith(start) || text.slice(8, 16) === start
  );
};

let toasts = 0;
export const showToast = (context: Context, text: string) => {
  toasts += 1;
  const toast: Toast = { id: toasts, text };
  context.state.toast = toast;
  context.render();
  settleThen(context, "toast", toastTime, () => {
    if (context.state.toast === toast) {
      delete context.state.toast;
      context.render();
    }
  });
};

interface Upload {
  address: string;
  channel: string;
  file: File;
  onProgress: (share: number) => void;
  signal: AbortSignal;
  token: string;
}
const upload = async ({
  address,
  channel,
  file,
  onProgress,
  signal,
  token,
}: Upload) => {
  if (signal.aborted) {
    return;
  }
  const { promise, resolve } = Promise.withResolvers<string | undefined>();
  const form = new FormData();
  form.append("file", file);
  form.append("front_chat_channel_token", channel);
  const xhr = new XMLHttpRequest();
  xhr.open("POST", address);
  xhr.setRequestHeader("Authorization", `Bearer ${token}`);
  xhr.upload.addEventListener("progress", ({ loaded, total }) => {
    if (total) {
      onProgress(loaded / total);
    }
  });
  xhr.addEventListener("progress", ({ loaded }) => {
    if (loaded > longestReply) {
      xhr.abort();
    }
  });
  xhr.addEventListener("loadend", () =>
    resolve(
      xhr.status >= 200 && xhr.status < 300 ? xhr.responseText : undefined
    )
  );
  signal.addEventListener("abort", () => xhr.abort(), { once: true });
  xhr.send(form);
  return await promise;
};

/** Check a file, upload it, and send it as a message. */
export const sendFile = async (context: Context, file: File) => {
  const { session, state } = context;
  const { conversation, settings, token } = state;
  const labels = labelsOf(context);
  if (!conversation || !settings || !token) {
    return;
  }
  if (file.size > sizeLimit) {
    showToast(context, `${labels.fileSize} ${sizeName}`);
    return;
  }
  if (!allowedTypes(context).includes(file.type)) {
    showToast(context, labels.fileType);
    return;
  }
  const head = new Uint8Array(await file.slice(0, 8).arrayBuffer());
  if (!isCurrent(context, state)) {
    return;
  }
  if (!matchesType(head, file.type)) {
    showToast(context, labels.fileContent);
    return;
  }
  const id = crypto.randomUUID();
  const local = { mime: file.type, name: file.name, size: file.size };
  const waiting: Message = {
    attachments: [{ ...local, address: "", progress: 0 }],
    author: { id: state.user ?? "", name: "" },
    body: "",
    delivery: "sending",
    id,
    inbound: false,
    time: Date.now(),
  };
  state.thread = {
    ...state.thread,
    messages: [...state.thread.messages, waiting],
  };
  context.render();
  const answer = await upload({
    address: `${serverOf(settings.region)}/attachment/${encodeURIComponent(conversation)}`,
    channel: settings.channel,
    file,
    onProgress: (progress) =>
      updateMessage(context, id, {
        attachments: [{ ...local, address: "", progress }],
      }),
    signal: session.signal,
    token,
  });
  if (session.signal.aborted || !isCurrent(context, state)) {
    return;
  }
  const { address } = readAttachment(fieldsOf(parseFields(answer)));
  if (!address) {
    updateMessage(context, id, { delivery: "failed" });
    return;
  }
  await sendMessage(context, { attachments: [{ ...local, address }], id });
};
