import type { Logger } from "./logger.js";
import type { SessionRecordingOptions } from "./options.js";

/** Whether a page of another origin shows this page in a frame. */
export const isInForeignPage = () => {
  if (window.parent === window) {
    return false;
  }
  try {
    // A page of this origin records the frame itself.
    return !window.parent.document;
  } catch {
    // The browser hides the document of another origin.
    return true;
  }
};

/** Exact origins only. A wildcard or a path would reach pages the site did not name. */
export const readOrigins = (
  options: SessionRecordingOptions,
  name: "allowedFrameOrigins" | "allowedParentOrigins",
  log: Logger
) => {
  const origins = (options[name] ?? []).flatMap((entry) => {
    const origin = URL.parse(entry)?.origin;
    return origin && origin !== "null" ? [origin] : [];
  });
  if (origins.length === 0) {
    log.problem(
      `\`recordCrossOriginIframes\` needs \`${name}\` in \`session_recording\`. No recording passes between the pages without it.`
    );
  }
  return origins;
};
