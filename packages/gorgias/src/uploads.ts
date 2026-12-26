import { fieldsOf, isText, textOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import type { App } from "./app.js";

const largest = 1024e3 * 20;
const most = 5;
const pause = 500;
const accepted = new Set(
  "gif jpeg jpg png webp bmp tif tiff heic heif 3gpp mp4 mov avi wmv webm pdf csv txt rtf doc docx xls xlsx ppt pptx ods tsv odt odm odp".split(
    " "
  )
);
const extensionOf = (name: string) =>
  name.includes(".") ? (name.split(".").at(-1)?.toLowerCase() ?? "") : "";

/** The reason why these files cannot be sent. */
const problemWith = ({ texts }: App, files: readonly File[]) => {
  if (files.length > most) {
    return texts.app("cannotUploadMoreFiles", { maxFilesPerUpload: most });
  }
  if (files.some(({ name }) => !accepted.has(extensionOf(name)))) {
    return texts.portal("fileExtensionNotSupported");
  }
  return files.some(({ size }) => size > largest)
    ? texts.app("uploadFileSmallerThan", { maxFileSize: "20MB" })
    : undefined;
};

/** Store one file with a permit from the service, which only the service can read back. */
const upload = async (app: App, file: File): Promise<Fields | undefined> => {
  const { account, http, options, session, signal } = app;
  if (signal.aborted) {
    return undefined;
  }
  const permit = await http.send({
    body: {
      appKey: account.appKey,
      applicationId: account.id,
      conversationId: session.conversation,
      filename: file.name,
      mimetype: file.type,
      size: String(file.size),
      token: (await options.recaptcha?.()) ?? null,
    },
    method: "POST",
    url: `${account.apiUrl}/attachments`,
  });
  const answer = fieldsOf(permit.value);
  const policy = fieldsOf(answer.signedPostPolicy);
  const place = textOf(policy.url);
  const url = textOf(answer.signedReadUrl);
  if (!permit.ok || !url || !place || URL.parse(place)?.protocol !== "https:") {
    return undefined;
  }
  const form = new FormData();
  for (const [name, value] of Object.entries(fieldsOf(policy.fields))) {
    if (isText(value)) {
      form.append(name, value);
    }
  }
  form.append("Content-Type", file.type);
  form.append("file", file);
  const stored = await http.send({ body: form, method: "POST", url: place });
  return stored.ok ? { contentType: file.type, url } : undefined;
};

/** Check and store the chosen files. Returns nothing when one of them fails. */
export const uploadFiles = async (app: App, files: readonly File[]) => {
  const { http, texts } = app;
  const problem = problemWith(app, files);
  if (problem) {
    app.notify(problem);
    return [];
  }
  app.notify(texts.app("inputAttachmentLoadingPlaceholder"));
  const results = await Promise.all(
    files.map(async (file, index) => {
      await http.pause(index * pause);
      return upload(app, file);
    })
  );
  const stored = results.filter((item) => item !== undefined);
  if (stored.length < files.length) {
    app.notify(texts.app("messageError"));
    return [];
  }
  app.unnotify();
  return stored;
};
