import type { Account } from "./account.js";
import { fieldsIn, flagIn } from "./fields.js";
import type { UploadRequest } from "./messages.js";
import type { ChatState, Notice } from "./state.js";
import { zendeskMessaging } from "./state.js";

const megabyte = 1024 * 1024;
export const zendeskSupport = "zendesk_support_liveagent";
export const zendeskChatPlatform = "zendesk_liveagent";
export const salesforce = "salesforce_liveagent";
export const isIntegration = (platform = "") =>
  platform.startsWith("handoff_integration_");

const images = ["gif", "heic", "heif", "jpeg", "jpg", "png", "webp"];
const zendeskTypes =
  "3g2 3gp 7z aac amr avi bmp csv doc docx eml gif har heic heif ics jfif jpeg jpg json key keynote log m4a m4v md mov mp3 mp4 mp4a mpeg mpg mpga neon numbers odt oga ogg ogv opus pages pdf png pps ppsx ppt pptx qt svg tif tiff txt vcf wav webm webp wmv xls xlsx xml yaml yml zip".split(
    " "
  );
const integrationTypes =
  "avif csv doc docx eml gif heic heif jpeg jpg key keynote log m4a m4v mov mp3 mp4 mp4a mpeg mpg numbers pages pdf png ppt pptx svg txt wav xls xlsx zip".split(
    " "
  );
const mimeTypes = new Map([
  ["image/heic", "heic"],
  ["image/heif", "heif"],
  ["image/jpg", "jpg"],
  ["image/svg+xml", "svg"],
  ["message/rfc822", "eml"],
  ["text/plain", "txt"],
]);

/** What a visitor can attach at the moment. */
export interface FileRules {
  /** Files go to the agent as soon as they are chosen. */
  direct: boolean;
  /** Empty when the service decides. */
  extensions: readonly string[];
  imageOnly: boolean;
  limit: number;
  megabytes: number;
  pdf: boolean;
}
const rules = (
  megabytes: number,
  change: Partial<FileRules> = {}
): FileRules => ({
  direct: true,
  extensions: [],
  imageOnly: false,
  limit: 1,
  megabytes,
  pdf: false,
  ...change,
});

export const fileRules = (
  state: ChatState,
  account: Account,
  options: {
    pdf: boolean;
    request?: UploadRequest | undefined;
    salesforceReady: boolean;
    zendeskChat: boolean;
  }
): FileRules | undefined => {
  const { platform } = state;
  if (state.live) {
    if (!account.fileUpload || account.features.file_upload === false) {
      return;
    }
    if (platform === zendeskMessaging) {
      return rules(50, { extensions: zendeskTypes });
    }
    if (platform === zendeskSupport) {
      return rules(50, { extensions: zendeskTypes });
    }
    if (isIntegration(platform)) {
      return rules(50, { extensions: integrationTypes });
    }
    if (platform === zendeskChatPlatform && options.zendeskChat) {
      return rules(20);
    }
    const allowed =
      flagIn(account.features, "salesforceFileTransfer") ??
      fieldsIn(account.features, "salesforceFileTransfer") !== undefined;
    return platform === salesforce && allowed && options.salesforceReady
      ? rules(5)
      : undefined;
  }
  if (state.pending || !account.imageUpload) {
    return;
  }
  const { request } = options;
  if (request) {
    return rules(request.limit, {
      direct: false,
      extensions: request.types.map((type) => type.slice(1).toLowerCase()),
      limit: 3,
      pdf: request.types.includes(".pdf"),
    });
  }
  return rules(50, {
    direct: false,
    extensions: options.pdf ? [...images, "pdf"] : images,
    imageOnly: true,
    limit: 3,
    pdf: options.pdf,
  });
};

const extensionOf = (name: string) =>
  name.includes(".") ? (name.split(".").at(-1)?.toLowerCase() ?? "") : "";
export const isPdf = (file: File) =>
  file.type === "application/pdf" || extensionOf(file.name) === "pdf";

const accepts = (file: File, { extensions }: FileRules) => {
  const { type } = file;
  const byType = mimeTypes.get(type) ?? type.split("/")[1] ?? "";
  return (
    extensions.length === 0 ||
    type === "" ||
    extensions.includes(byType) ||
    extensions.includes(extensionOf(file.name))
  );
};

/** Pictures have a list of types that people can read. */
const typeNames = "PNG, JPG, GIF, WebP or HEIC";
export const unsupported = (file: File, given: FileRules): Notice => {
  if (!given.imageOnly) {
    return { key: "UNSUPPORTED_FILE" };
  }
  const fileType = extensionOf(file.name).toUpperCase();
  const values = { acceptedTypes: typeNames, fileType };
  if (given.pdf) {
    return {
      key: fileType ? "FILE_UNSUPPORTED_TYPE" : "FILE_UNSUPPORTED_TYPE_NO_TYPE",
      values,
    };
  }
  return {
    key: fileType ? "IMAGE_UNSUPPORTED_TYPE" : "IMAGE_UNSUPPORTED_TYPE_UNKNOWN",
    values,
  };
};
export const tooLarge = (file: File, given: FileRules): Notice => {
  const key = given.imageOnly ? "IMAGE_TOO_LARGE" : "MAX_FILE_SIZE";
  const pdf = isPdf(file) && !given.direct;
  return {
    key: pdf ? "PDF_TOO_LARGE" : key,
    values: {
      maxFileSizeInMB: pdf ? Math.min(20, given.megabytes) : given.megabytes,
    },
  };
};

/** Explain why a file cannot be attached. */
export const refusalOf = (file: File, given: FileRules): Notice | undefined => {
  if (!accepts(file, given)) {
    return unsupported(file, given);
  }
  const pdf = isPdf(file) && !given.direct;
  const megabytes = pdf ? Math.min(20, given.megabytes) : given.megabytes;
  return file.size > megabytes * megabyte ? tooLarge(file, given) : undefined;
};

export const acceptOf = ({ extensions }: FileRules) =>
  extensions.map((name) => `.${name}`).join(",");

/** Large files need more time than the usual limit allows. */
export const uploadTimeout = (size: number) =>
  Math.max(120_000, (size / (50 * megabyte)) * 120_000);
