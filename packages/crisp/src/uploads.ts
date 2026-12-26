import { fieldsOf, numberOf, textOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import { isWebAddress } from "./checks.js";
import { childField } from "./wire.js";
import type { Wire } from "./wire.js";

const shrinkable = /^image\/(?:jpe?g|png|webp)$/u;
const longestSide = 2800;

export type UploadError = "failed" | "too-large";

/** Reduce photos that are larger than operators can use. */
const shrinkImage = async (file: File) => {
  if (!shrinkable.test(file.type)) {
    return file;
  }
  try {
    const bitmap = await createImageBitmap(file);
    const scale = longestSide / Math.max(bitmap.width, bitmap.height);
    if (scale >= 1) {
      bitmap.close();
      return file;
    }
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    canvas
      .getContext("2d")
      ?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    const { promise, resolve } = Promise.withResolvers<Blob | null>();
    canvas.toBlob(resolve, file.type, 0.9);
    const smaller = await promise;
    return smaller ? new File([smaller], file.name, { type: file.type }) : file;
  } catch {
    return file;
  }
};

const put = (url: string, file: File, signal: AbortSignal) => {
  const { promise, resolve } = Promise.withResolvers<boolean>();
  const xhr = new XMLHttpRequest();
  const cancel = () => xhr.abort();
  if (signal.aborted) {
    resolve(false);
    return promise;
  }
  xhr.open("PUT", url);
  xhr.setRequestHeader("Content-Disposition", "attachment");
  if (file.type) {
    xhr.setRequestHeader("Content-Type", file.type);
  }
  xhr.addEventListener("loadend", () => {
    signal.removeEventListener("abort", cancel);
    resolve(xhr.status >= 200 && xhr.status < 300);
  });
  signal.addEventListener("abort", cancel, { once: true });
  xhr.send(file);
  return promise;
};

/** Ask the service for a storage address, then send each file to it in turn. */
export const createUploads = (wire: Wire) => {
  const waiting = new Map<string, (reply: Fields) => void>();
  let queue = Promise.resolve();
  let last = 0;
  wire.socket.on("bucket:url:upload:generated", (reply) => {
    const id = String(reply.id);
    waiting.get(id)?.(reply);
    waiting.delete(id);
  });

  const upload = async (session: string, original: File) => {
    const file = await shrinkImage(original);
    last = Math.max(last + 1, Date.now());
    const id = String(last);
    const signature = wire.sign(session, id);
    const token = await wire.tickets.session(session);
    wire.signal.throwIfAborted();
    const { promise, resolve } = Promise.withResolvers<Fields>();
    waiting.set(id, resolve);
    const cancel = wire.scope.timeout(() => resolve({}), 30_000);
    wire.socket.emit("bucket:url:upload:generate", {
      ...childField(wire, session),
      file: { name: file.name, size: file.size, type: file.type },
      from: "visitor",
      id,
      ...(signature && { signature }),
      ...(token && { ticket: { token } }),
    });
    const reply = await promise;
    cancel();
    const { resource, signed } = fieldsOf(reply.url);
    const limit = numberOf(fieldsOf(reply.policy).size_limit) ?? Infinity;
    const target = textOf(signed);
    const url = textOf(resource);
    if (file.size > limit) {
      throw new Error("too-large");
    }
    if (
      !isWebAddress(target) ||
      !isWebAddress(url) ||
      !(await put(target, file, wire.signal))
    ) {
      throw new Error("failed");
    }
    return { name: file.name, type: file.type, url };
  };

  return (session: string, file: File) => {
    const { promise, reject, resolve } =
      Promise.withResolvers<Awaited<ReturnType<typeof upload>>>();
    const previous = queue;
    const run = async () => {
      await previous;
      try {
        resolve(await upload(session, file));
      } catch (error) {
        reject(error);
      }
    };
    queue = run();
    return promise;
  };
};

export type Upload = ReturnType<typeof createUploads>;
