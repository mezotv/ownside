import { isCallable } from "@ownside/core/callable";

import { Limit } from "./codes.js";
import type { Context } from "./context.js";
import type { ClaritySettings } from "./settings.js";

const requestTimeout = 15_000;
const replyLimit = 1_048_576;

export interface DeliveryParts {
  /** Account for the time a task takes. */
  measure: Context["measure"];
  /** Called after an upload that failed or was repeated. */
  onAttempt: (sequence: number, attempts: number, status: number) => void;
  onLimit: (code: number) => void;
  onReply: (text: string) => void;
  onStored: (sequence: number) => void;
  onTimeout: (address: string) => void;
  /** Aborts when nothing more may be sent, also after the run has ended. */
  permission: AbortSignal;
  settings: ClaritySettings;
  signal: AbortSignal;
}
type Response = Pick<XMLHttpRequest, "responseText" | "status">;
interface Upload {
  attempts?: number;
  compressed?: Uint8Array<ArrayBuffer> | undefined;
  data: string;
  /** Use a beacon, because the page may be closing. */
  last?: boolean;
  sequence: number;
}

const beacon = (address: string, { data, last }: Upload) => {
  try {
    return last === true && navigator.sendBeacon(address, data);
  } catch {
    // Fall back to a request, which may not survive the page.
    return false;
  }
};

/** Send uploads and repeat one that fails. */
export const createDelivery = (parts: DeliveryParts) => {
  const { settings, signal } = parts;

  const request = (address: string, { compressed, data }: Upload) => {
    const { promise, resolve } = Promise.withResolvers<Response>();
    const xhr = new XMLHttpRequest();
    const cancel = () => xhr.abort();
    xhr.open("POST", address, true);
    xhr.timeout = requestTimeout;
    xhr.withCredentials = true;
    xhr.addEventListener("timeout", () => parts.onTimeout(address));
    const checkSize = ({ loaded }: ProgressEvent) => {
      if (loaded > replyLimit) {
        // Browsers can report progress once more while they abort.
        xhr.removeEventListener("progress", checkSize);
        resolve({ responseText: "", status: xhr.status });
        cancel();
      }
    };
    xhr.addEventListener("progress", checkSize);
    xhr.addEventListener("loadend", () => {
      parts.permission.removeEventListener("abort", cancel);
      resolve(xhr);
    });
    parts.permission.addEventListener("abort", cancel);
    if (compressed) {
      xhr.setRequestHeader("Accept", "application/x-clarity-gzip");
    }
    xhr.send(compressed ?? data);
    return promise;
  };
  /** Handle a response. Return the upload to repeat, if any. */
  const settle = (
    { attempts = 1, data, sequence }: Upload,
    { responseText, status }: Response
  ): Upload | undefined => {
    const accepted = status >= 200 && status <= 208;
    const repeat = { attempts: attempts + 1, data, sequence };
    if (!accepted && attempts <= 1) {
      if (status >= 400 && status < 500) {
        parts.onLimit(Limit.Server);
        return;
      }
      if (status === 0) {
        settings.upload = settings.fallback || settings.upload;
      }
      parts.onAttempt(sequence, attempts, status);
      return repeat;
    }
    if (attempts > 1) {
      parts.onAttempt(sequence, attempts, status);
    }
    if (status === 200 && responseText) {
      parts.onReply(responseText);
    }
    if (accepted && !signal.aborted) {
      parts.onStored(sequence);
    }
    return status === 0 ? { ...repeat, last: true } : undefined;
  };
  const post = async (upload: Upload): Promise<void> => {
    const { upload: target } = settings;
    const { data, sequence } = upload;
    if (parts.permission.aborted || !target) {
      return;
    }
    if (isCallable(target)) {
      target(data);
      parts.onStored(sequence);
      return;
    }
    if (beacon(target, upload)) {
      parts.onStored(sequence);
      return;
    }
    const response = await request(target, upload);
    if (parts.permission.aborted || signal.aborted) {
      return;
    }
    let repeat: Upload | undefined;
    parts.measure(() => {
      repeat = settle(upload, response);
    });
    if (repeat) {
      const sent = post(repeat);
      if (repeat.last) {
        parts.onLimit(Limit.Retry);
      }
      await sent;
    }
  };

  return { post };
};
