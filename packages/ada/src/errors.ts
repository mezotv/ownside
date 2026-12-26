export type AdaEmbedErrorCode =
  | "start_already_active"
  | "start_interrupted"
  | "start_owner_conflict";

const reasons: Record<AdaEmbedErrorCode, string> = {
  start_already_active: "Ada Embed has already been started.",
  start_interrupted: "Ada Embed start was interrupted by stop() or destroy().",
  start_owner_conflict:
    "Another adaEmbed interface already runs on this page. Stop it first.",
};

export class AdaEmbedError extends Error {
  readonly code: AdaEmbedErrorCode;

  constructor(code: AdaEmbedErrorCode) {
    super(reasons[code]);
    this.name = "AdaEmbedError";
    this.code = code;
  }
}

export const notStarted = () =>
  new Error(
    "Actions cannot be called until Embed has been instantiated. Try running `adaEmbed.start({...})`."
  );
export const notControlled = () =>
  new Error(
    "ProgrammaticControlNotEnabled: this API requires `start({ enableProgrammaticControl: true })`."
  );
export const missingHandle = () =>
  new Error(
    "Ada Embed: start(settings) requires a handle when no client has been created yet."
  );
