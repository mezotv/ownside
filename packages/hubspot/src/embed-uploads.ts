import { parseFields, textOf } from "@ownside/core/values";

import type { EmbedCheck } from "./embed-check.js";
import { perQuestion } from "./embed-list.js";
import type { Part } from "./embed-parts.js";

const largest = 104_857_600;
/** The end of the bar is for the answer of the server. */
const mostWhileSending = 99;
/** Stands for files that HubSpot does not have yet. */
const pending = "-";

export interface UploadHost {
  redraw: () => void;
  /** Take the name that HubSpot gave to the files as the answer. */
  set: (name: string, value: string) => void;
  signal: AbortSignal;
  text: (key: string) => string;
  url: string;
}
interface KeptFiles {
  files: readonly File[];
  progress: number;
  sending: Promise<null> | undefined;
  stop: (() => void) | undefined;
}
/** Files go to HubSpot as soon as the visitor chooses them. */
export const createUploads = ({
  redraw,
  set,
  signal,
  text,
  url,
}: UploadHost) => {
  const kept = perQuestion((): KeptFiles => ({
    files: [],
    progress: 0,
    sending: undefined,
    stop: undefined,
  }));
  const send = (name: string) => {
    const own = kept(name);
    const { promise, resolve } = Promise.withResolvers<null>();
    const xhr = new XMLHttpRequest();
    const cancel = () => xhr.abort();
    const settle = (value: string, progress: number) => {
      own.progress = progress;
      own.sending = undefined;
      own.files = value === pending ? own.files : [];
      signal.removeEventListener("abort", cancel);
      resolve(null);
      set(name, value);
      redraw();
    };
    xhr.open("POST", url);
    xhr.upload.addEventListener("progress", (event) => {
      if (event.lengthComputable && own.sending === promise) {
        own.progress = (event.loaded / event.total) * mostWhileSending;
        redraw();
      }
    });
    xhr.addEventListener("loadend", () => {
      if (own.sending !== promise) {
        resolve(null);
        return;
      }
      const id =
        xhr.status === 202
          ? textOf(parseFields(xhr.responseText)?.uploadGuid)
          : undefined;
      if (id) {
        settle(id, 100);
      } else {
        own.files = [];
        settle(pending, 0);
      }
    });
    signal.addEventListener("abort", cancel, { once: true });
    const body = new FormData();
    for (const file of own.files) {
      body.append(name, file);
    }
    own.sending = promise;
    own.stop = () => {
      own.sending = undefined;
      xhr.abort();
    };
    xhr.send(body);
    return promise;
  };
  return {
    checks: ({ kind, name }: Part): readonly EmbedCheck[] =>
      kind === "file"
        ? [
            () =>
              kept(name).files.some(({ size }) => size > largest)
                ? [{ key: "FILE_TOO_LARGE" }]
                : [],
            async () => {
              const own = kept(name);
              if (own.files.length > 0) {
                await (own.sending ?? send(name));
              }
              return [];
            },
          ]
        : [],
    choose(name: string, files: readonly File[]) {
      const own = kept(name);
      own.stop?.();
      own.files = files;
      own.progress = 0;
      set(name, files.length > 0 ? pending : "");
    },
    infoOf(name: string) {
      const { progress } = kept(name);
      if (progress === 100) {
        return (
          text("FILE_LABEL_UPLOAD_COMPLETE") || "FILE_LABEL_UPLOAD_COMPLETE"
        );
      }
      return progress > 0
        ? `${text("FILE_LABEL_UPLOADING") || "FILE_LABEL_UPLOADING"} ${progress.toFixed(0)}%`
        : "";
    },
  };
};
