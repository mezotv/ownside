import { isText, listOf, parseFields } from "@ownside/core/values";
import type { Value } from "@ownside/core/values";

/** What a page and the recorders in its frames say to each other. */
export const commands = {
  consent: "SetConsent",
  endPreview: "EndPreviewMode",
  events: "EvtBundle",
  greet: "GreetFrame",
  identify: "SetFrameId",
  request: "RequestFrameId",
  restart: "RestartFrame",
  shutdown: "ShutdownFrame",
} as const;

export type FrameMessage = [command: string, ...values: Value[]];

/** Only a window of this origin receives the message. */
export const post = (target: Window, origin: string, message: FrameMessage) => {
  target.postMessage(JSON.stringify({ __fs: message }), origin);
};

/** Other scripts of the page also send messages. */
export const readMessage = ({
  data,
}: MessageEvent): FrameMessage | undefined => {
  const [command, ...values] = listOf(
    isText(data) ? parseFields(data)?.__fs : undefined
  );
  return isText(command) ? [command, ...values] : undefined;
};
