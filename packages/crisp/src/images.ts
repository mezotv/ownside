import { fieldsOf, textOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

const host = "https://image.crisp.chat";
const isHosted = (url: string) => url.startsWith(`${host}/`);

const processed = (step: string, url: string, size = "") =>
  isHosted(url)
    ? url
    : `${host}/process/${step}/?url=${encodeURIComponent(url)}${size}`;
/** The image service loads remote pictures, so visitors do not contact their hosts. */
export const originalImage = (url: string) => processed("original", url);
export const resizedImage = (url: string, size = 600) =>
  processed("resize", url, `&width=${size}&height=${size}`);

export interface Face {
  type: string;
  id: string;
  avatar?: string | undefined;
}

export const personOf = (user: Fields): Face => ({
  avatar: textOf(user.avatar),
  id: textOf(user.user_id) ?? "",
  type: textOf(user.type) ?? "operator",
});

/** Addresses of the pictures of operators and of the website. */
export const createFaces = (
  websiteId: string,
  buster: string,
  operatorAvatar: string
) => {
  const face = (size: number, { avatar, id, type }: Face) => {
    if (avatar && isHosted(avatar)) {
      return avatar;
    }
    return avatar
      ? `${processed("thumbnail", avatar, `&width=${size}&height=${size}`)}&${buster}`
      : `${host}/avatar/${type}/${id || "default"}/${size}/?${buster}`;
  };
  const website: Face = { id: websiteId, type: "website" };
  return {
    face,
    /** The author of a message, unless the website hides who answers. */
    message(raw: Fields) {
      if (operatorAvatar === "hide") {
        return;
      }
      return face(
        120,
        operatorAvatar === "website" ? website : personOf(fieldsOf(raw.user))
      );
    },
    website,
  };
};

export type Faces = ReturnType<typeof createFaces>;
