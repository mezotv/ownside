import { fieldsOf, textOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import { fieldsIn, textIn, unwrap } from "./fields.js";
import {
  fileRules,
  isIntegration,
  isPdf,
  refusalOf,
  salesforce,
  tooLarge,
  unsupported,
  uploadTimeout,
  zendeskChatPlatform,
  zendeskSupport,
} from "./file-rules.js";
import type { FileRules } from "./file-rules.js";
import type { Sending } from "./sending.js";
import { zendeskMessaging } from "./state.js";
import type { Attachment, Context, Notice } from "./state.js";
import type { Answer } from "./wire.js";
import type { ZendeskFile } from "./zendesk-chat.js";

interface Upload {
  /** The service also keeps the file with the conversation. */
  durable?: boolean | undefined;
  key?: string | undefined;
  mimeType: string;
  name: string;
  url: string;
}
interface SalesforceRequest {
  fileToken: string;
  sessionId: string;
  url: string;
}

const over = new Set([
  "chatter_not_found",
  "conversation_not_found",
  "invalid_context",
  "malformed_conversation",
  "not_live",
  "stale_conversation",
  "wrong_platform",
]);
const mediaTimeout = 60_000;
const isUnclear = (status: number) =>
  status === 0 || status === 408 || status >= 500;

const readUpload = (body: Answer["body"], file: File): Upload | undefined => {
  const source = unwrap(body);
  const nested = fieldsIn(source, "attachment");
  const url = textIn(source, "url") ?? textIn(nested, "mediaUrl");
  return url
    ? {
        key: textIn(source, "s3_key"),
        mimeType:
          textIn(source, "mimeType") ??
          textIn(nested, "mediaType") ??
          file.type,
        name: textIn(source, "filename") ?? file.name,
        url,
      }
    : undefined;
};

const release = (item: Attachment) => {
  if (item.preview) {
    URL.revokeObjectURL(item.preview);
  }
};

export const createFiles = (
  context: Context,
  sending: Sending,
  sendToZendesk?: (file: File) => Promise<ZendeskFile | undefined>
) => {
  const { account, scope, service, state, transcript, wire } = context;
  let request: SalesforceRequest | undefined;

  const failure = (
    { status }: Answer,
    file: File,
    given: FileRules
  ): Notice => {
    if (status === 413) {
      return tooLarge(file, given);
    }
    if (status === (state.platform === zendeskSupport ? 415 : 400)) {
      return unsupported(file, given);
    }
    const pdf = isPdf(file) ? "PDF_UPLOAD_TECHNICAL_ISSUE" : undefined;
    return {
      key: given.direct
        ? "TECHNICAL_ISSUES"
        : (pdf ?? "IMAGE_UPLOAD_TECHNICAL_ISSUE"),
    };
  };
  const rulesNow = () => {
    const last = transcript.all.at(-1)?.content;
    return fileRules(state, account, {
      pdf: service.pdfUpload,
      request: last?.type === "quick_replies" ? last.upload : undefined,
      salesforceReady: request !== undefined,
      zendeskChat: sendToZendesk !== undefined,
    });
  };

  const post = (
    path: string,
    file: File,
    fields: Record<string, string> = {}
  ) => {
    const form = new FormData();
    form.append("file", file, file.name);
    for (const [name, value] of Object.entries(fields)) {
      form.append(name, value);
    }
    return wire.call(path, {
      form,
      method: "POST",
      timeout: uploadTimeout(file.size),
    });
  };
  const query = () =>
    `?conversation_id=${encodeURIComponent(state.conversation ?? "")}`;

  const uploadToIntegration = async (file: File) => {
    const answer = await post(`handoffs/durable_file_upload${query()}`, file);
    const reason = textOf(fieldsOf(answer.body).failure_reason);
    const missing = answer.status === 404 && reason === undefined;
    if (answer.status === 0 || missing || reason === "retention_disabled") {
      return post("handoffs/file_upload", file, {
        conversation_id: state.conversation ?? "",
      });
    }
    return { ...answer, durable: true };
  };
  const uploadToSalesforce = async (file: File, target: SalesforceRequest) => {
    const answer = await post("salesforce_file_transfer", file, {
      chatId: target.sessionId,
      conversationId: state.conversation ?? "",
      fileToken: target.fileToken,
      instanceUrl: target.url,
    });
    request = undefined;
    return answer;
  };
  const upload = (file: File): Promise<Answer & { durable?: boolean }> => {
    const { platform } = state;
    if (platform === zendeskMessaging) {
      return post("zendesk_messaging_glass/attachment_upload", file);
    }
    if (platform === zendeskSupport) {
      return post("zendesk_support/file_upload", file, {
        conversation_id: state.conversation ?? "",
      });
    }
    return uploadToIntegration(file);
  };

  const failed = (message: Notice, retry?: () => void) => {
    state.uploadFailure = { message, retry };
    context.changed();
  };
  /** Pass the address of an uploaded file on to the agent. */
  const deliver = async (file: File, done: Upload): Promise<void> => {
    const inZendesk = state.platform === zendeskMessaging;
    const isPicture = inZendesk && file.type.startsWith("image/");
    const mimeType = file.type || done.mimeType;
    const draft = {
      content: isPicture
        ? { altText: file.name, type: "picture" as const, url: done.url }
        : {
            mimeType,
            name: file.name,
            type: "downloadable" as const,
            url: done.url,
          },
      // oxlint-disable-next-line sort-keys -- The service receives the fields in this order.
      extra: {
        url: done.url,
        mime_type: mimeType,
        name: file.name,
        s3_key: done.key,
      },
      type: isPicture ? "picture" : "downloadable",
    };
    const result = await sending.send({
      ...draft,
      path: "message/handoff_media/",
      route: {
        conversation_id: state.conversation,
        handoff_platform: state.platform,
      },
      timeout: mediaTimeout,
      unshown: true,
    });
    const { reason, status = 0, temporary = "" } = result;
    const again = () => deliver(file, done);
    if (!result.accepted && reason?.includes("is not configured")) {
      if (inZendesk && !isPicture) {
        failed({ key: "RECIPIENT_UNSUPPORTED" });
        return;
      }
      const fallback = await sending.send({ ...draft, body: "" });
      if (!fallback.accepted) {
        failed({ key: "TECHNICAL_ISSUES" }, again);
      }
    } else if (reason === "definite_rejection") {
      failed({ key: "RECIPIENT_UNSUPPORTED" });
    } else if (reason !== undefined && over.has(reason)) {
      failed({ key: "FILE_UPLOAD_HANDOFF_ENDED" });
    } else if (result.accepted ? done.durable : isUnclear(status)) {
      if (!(await sending.arrived(temporary))) {
        failed({ key: "FILE_DELIVERY_UNKNOWN" });
      }
    } else if (!result.accepted) {
      failed({ key: "TECHNICAL_ISSUES" }, again);
    }
  };
  /** The agent has the file already, so only the history can still miss it. */
  const record = async ({
    mimeType,
    name,
    url,
  }: ZendeskFile): Promise<void> => {
    const {
      accepted,
      reason,
      status = 0,
      temporary = "",
    } = await sending.send({
      content: { mimeType, name, type: "downloadable", url },
      // oxlint-disable-next-line sort-keys -- The service receives the fields in this order.
      extra: {
        url,
        mime_type: mimeType,
        name,
      },
      path: "message/handoff_media/",
      route: {
        conversation_id: state.conversation,
        handoff_platform: state.platform,
      },
      timeout: mediaTimeout,
      type: "downloadable",
      unpaced: true,
      unshown: true,
    });
    if (accepted) {
      return;
    }
    if (isUnclear(status)) {
      if (!(await sending.arrived(temporary))) {
        failed({ key: "FILE_DURABILITY_UNKNOWN" });
      }
    } else if (reason !== undefined && over.has(reason)) {
      failed({ key: "FILE_DURABILITY_UNKNOWN" });
    } else {
      failed({ key: "FILE_DURABILITY_FAILED" }, () =>
        record({ mimeType, name, url })
      );
    }
  };
  const sendNow = async (file: File, given: FileRules): Promise<void> => {
    state.uploadFailure = undefined;
    state.uploading = true;
    context.changed();
    const conversation = context.thread.id;
    const again = () => sendNow(file, given);
    if (state.platform === zendeskChatPlatform && sendToZendesk) {
      const sent = await sendToZendesk(file);
      state.uploading = false;
      if (!sent) {
        failed({ key: "TECHNICAL_ISSUES" }, again);
      } else if (sent.url) {
        await record(sent);
      } else {
        failed({ key: "FILE_DELIVERY_UNKNOWN" });
      }
      context.changed();
      return;
    }
    const target = state.platform === salesforce ? request : undefined;
    const answer: Answer & { durable?: boolean } = target
      ? await uploadToSalesforce(file, target)
      : await upload(file);
    if (conversation !== context.thread.id) {
      return;
    }
    state.uploading = false;
    context.changed();
    if (target) {
      if (!answer.ok) {
        const { status } = answer;
        failed(
          isUnclear(status) && status !== 0
            ? { key: "FILE_DELIVERY_UNKNOWN" }
            : failure(answer, file, given)
        );
      }
      return;
    }
    const done = answer.ok ? readUpload(answer.body, file) : undefined;
    const isComplete =
      done && (!isIntegration(state.platform) || done.key !== undefined);
    if (isComplete) {
      await deliver(file, { ...done, durable: answer.durable });
    } else {
      failed(failure(answer, file, given), again);
    }
  };

  const remove = (id: string) => {
    const item = state.attachments.find((entry) => entry.id === id);
    if (item) {
      release(item);
      state.attachments = state.attachments.filter((entry) => entry !== item);
      state.attachmentsShown &&= state.attachments.length > 1;
      state.attachmentNotice = {
        key: rulesNow()?.pdf ? "FILE_REMOVED" : "IMAGE_REMOVED",
      };
      context.changed();
    }
  };
  const attach = async (file: File, given: FileRules) => {
    const item: Attachment = {
      file,
      id: crypto.randomUUID(),
      name: file.name,
      preview: file.type.startsWith("image/")
        ? URL.createObjectURL(file)
        : undefined,
    };
    state.attachments = [...state.attachments, item];
    state.attachmentNotice = {
      key: "IMAGE_UPLOADING",
      values: { name: file.name },
    };
    context.changed();
    const answer = await post(`messaging/attachments${query()}`, file);
    if (!state.attachments.includes(item)) {
      return;
    }
    const done = answer.ok ? readUpload(answer.body, file) : undefined;
    if (done?.key) {
      item.key = done.key;
      item.mimeType = done.mimeType || file.type;
      item.name = done.name;
      item.url = done.url;
      state.attachmentNotice = {
        key: "IMAGE_ATTACHED",
        values: { name: done.name },
      };
    } else {
      release(item);
      state.attachments = state.attachments.filter((entry) => entry !== item);
      state.attachmentError = {
        file: file.name,
        ...failure(answer, file, given),
      };
      state.attachmentNotice = undefined;
    }
    context.changed();
  };
  const releaseAll = () => {
    for (const item of state.attachments) {
      release(item);
    }
  };
  scope.add(releaseAll);

  return {
    choose(files: readonly File[]) {
      const given = rulesNow();
      state.attachmentError = undefined;
      const [first] = files;
      if (!given || !first) {
        return;
      }
      if (given.direct) {
        const refusal: Notice | undefined =
          files.length > 1
            ? { key: "MULTIPLE_FILES" }
            : refusalOf(first, given);
        if (refusal) {
          failed(refusal);
        } else {
          sendNow(first, given);
        }
        return;
      }
      for (const file of files) {
        const others = state.attachments.filter(
          (item) => isPdf(item.file) === isPdf(file)
        );
        const limit = isPdf(file) ? 2 : given.limit;
        if (others.length >= limit) {
          state.attachmentError = {
            key: "MAX_FILE_COUNT",
            values: { maxFileCount: limit },
          };
          break;
        }
        const refusal = refusalOf(file, given);
        if (refusal) {
          state.attachmentError = { file: file.name, ...refusal };
        } else {
          attach(file, given);
        }
      }
      context.changed();
    },
    clear() {
      releaseAll();
      request = undefined;
    },
    remove,
    /** An agent asks for a file, or no longer needs it. */
    requested(data: Fields) {
      const type = textIn(data, "type");
      const sessionId = textIn(data, "sessionId");
      const fileToken = textIn(data, "fileToken");
      const url = textIn(data, "uploadServletUrl");
      request =
        type === "Requested" && sessionId && fileToken && url
          ? { fileToken, sessionId, url }
          : undefined;
    },
    get rules() {
      return rulesNow();
    },
    /** Send the attached files. A text goes along with the first one. */
    async submit(text: string) {
      const items = state.attachments.filter((item) => item.url);
      const isGroup = items.length > 1;
      const group = isGroup ? crypto.randomUUID() : undefined;
      for (const [index, item] of items.entries()) {
        const url = item.url ?? "";
        const caption = index === 0 && text ? text : undefined;
        // Each file waits for the one before it, so that they keep their order.
        // oxlint-disable-next-line no-await-in-loop
        const result = await sending.send({
          body: "",
          content: {
            caption,
            group,
            mimeType: item.mimeType,
            name: item.name,
            type: "downloadable",
            url,
          },
          // oxlint-disable-next-line sort-keys -- The service receives the fields in this order.
          extra: {
            url,
            mime_type: item.mimeType,
            name: item.name,
            s3_key: item.key,
            caption,
            attachment_group_id: group,
            attachment_group_final: isGroup
              ? index === items.length - 1
              : undefined,
          },
          silent: true,
          type: "downloadable",
          unpaced: index > 0,
        });
        if (!result.accepted) {
          return false;
        }
        release(item);
        state.attachments = state.attachments.filter((entry) => entry !== item);
      }
      context.changed();
      return items.length > 0;
    },
    get uploading() {
      return state.attachments.some((item) => !item.url);
    },
  };
};
export type Files = ReturnType<typeof createFiles>;
