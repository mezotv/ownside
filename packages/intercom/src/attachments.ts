import { quietly } from "@ownside/core/async";
import { textOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";
import type { Composer } from "@ownside/widget/composer";
import { element } from "@ownside/widget/dom";

import { idOf, rowsOf } from "./data.js";
import type { Services } from "./services.js";

const sizeOf = async (file: File) => {
  if (!file.type.startsWith("image/")) {
    return null;
  }
  const bitmap = await quietly(createImageBitmap(file));
  const size = bitmap && { height: bitmap.height, width: bitmap.width };
  bitmap?.close();
  return size ?? null;
};

/** Send a file to the storage address that Intercom returns for it. */
export const uploadFile = async (
  { session, signal }: Services,
  file: File
): Promise<Fields | undefined> => {
  const size = await sizeOf(file);
  const answer = await session.read("/uploads", {
    include_metadata: true,
    // oxlint-disable-next-line sort-keys -- The service receives the fields in this order.
    upload: JSON.stringify({
      original_filename: file.name,
      size_in_bytes: file.size,
      content_type: file.type,
      ...size,
    }),
  });
  const target = textOf(answer?.upload_destination);
  if (!answer || !target || URL.parse(target)?.protocol !== "https:") {
    return;
  }
  const form = new FormData();
  // oxlint-disable-next-line sort-keys -- The service receives the fields in this order.
  const fields = {
    key: answer.key,
    acl: answer.acl,
    "Content-Type": answer.content_type,
    AWSAccessKeyId: answer.aws_access_key,
    policy: answer.policy,
    signature: answer.signature,
    success_action_status: answer.success_action_status,
  };
  for (const [name, value] of Object.entries(fields)) {
    form.append(name, idOf(value));
  }
  form.append("file", file);
  const stored = await quietly(
    fetch(target, { body: form, method: "POST", signal })
  );
  return stored?.ok
    ? // oxlint-disable-next-line sort-keys -- The service receives the fields in this order.
      {
        id: idOf(answer.id),
        url: answer.public_url,
        name: file.name,
        contentType: file.type,
        size: file.size,
        ...size,
      }
    : undefined;
};

/** Add a GIF search beside the composer. */
export const addGifPicker = (
  { labels, session }: Services,
  composer: Composer,
  onSelect: (block: Fields) => void
) => {
  const results = element("div", { class: "gifs" });
  const search = element("input", {
    "aria-label": labels.gifSearch,
    class: "search",
    placeholder: labels.gifSearch,
    type: "search",
  });
  const picker = element(
    "div",
    { class: "picker", hidden: true },
    search,
    results
  );
  composer.element.before(picker);
  let latest = 0;
  const load = async () => {
    latest += 1;
    const request = latest;
    const answer = await session.read("/gifs", { query: search.value.trim() });
    if (request !== latest) {
      return;
    }
    results.replaceChildren(
      ...rowsOf(answer?.results).map((gif) => {
        const button = element(
          "button",
          { "aria-label": labels.gifSend, type: "button" },
          element("img", { alt: "", src: textOf(gif.previewUrl ?? gif.url) })
        );
        button.addEventListener("click", () => {
          picker.hidden = true;
          // oxlint-disable-next-line sort-keys -- The service receives the fields in this order.
          onSelect({
            type: "image",
            url: gif.url,
            width: gif.width,
            height: gif.height,
          });
        });
        return button;
      })
    );
  };
  let timer: ReturnType<typeof setTimeout> | undefined;
  search.addEventListener("input", () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      void load();
    }, 400);
  });
  const button = composer.addTool(labels.gif, "GIF", () => {
    picker.hidden = !picker.hidden;
    if (!picker.hidden) {
      void load();
    }
  });
  return {
    hide() {
      picker.hidden = true;
    },
    setVisible(visible: boolean) {
      button.hidden = !visible;
    },
  };
};
