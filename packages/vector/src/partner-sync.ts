import { later } from "@ownside/core/client";
import { hiddenFrame } from "@ownside/core/frames";

const frameId = "li_sync_frame";
const answerTime = 250;

/** Open LiveIntent's partner sync page in a hidden frame, and save the state that it returns. */
export const syncPartners = async (
  signal: AbortSignal,
  url: string,
  handlers: { onSilence: () => void; save: (state: string) => void }
) => {
  if (document.querySelector(`#${frameId}`)) {
    return;
  }
  const { origin } = new URL(url);
  let answered = false;
  window.addEventListener(
    "message",
    ({ data, origin: sender }: MessageEvent<string | object | null>) => {
      if (sender !== origin || !data || data !== String(data)) {
        return;
      }
      answered = true;
      const state = new URLSearchParams(String(data)).get("_li_ss");
      if (state !== null) {
        handlers.save(state);
      }
    },
    { signal }
  );
  const loaded = await hiddenFrame(signal, {
    attributes: { id: frameId, title: "data" },
    url,
  });
  if (loaded) {
    later(signal, answerTime, () => {
      if (!answered) {
        handlers.onSilence();
      }
    });
  }
};
