import type { Kit } from "./kit.js";
import type { Model } from "./model.js";

const isPicture = ({ type }: File) => type.startsWith("image/");

/** Let the visitor drop, paste or choose pictures, and ask before sending them. */
export const createUpload = (
  { button, make }: Kit,
  model: Model,
  target: HTMLElement
) => {
  const input = make("input", {
    accept: "image/*",
    "aria-label": "Pictures",
    hidden: "",
    multiple: "",
    type: "file",
  });
  const element = make("div", { class: "upload", hidden: "" });
  const close = () => {
    element.hidden = true;
    element.replaceChildren();
    input.value = "";
  };
  const offer = (files: readonly File[]) => {
    const pictures = files.filter(isPicture);
    if (pictures.length === 0 || model.isBlocked) {
      return;
    }
    const status = make("p", { role: "status" });
    const upload = async () => {
      const { active } = model.conversations;
      if (!active) {
        return;
      }
      status.textContent = "Uploading...";
      try {
        await model.chat.attach(active, pictures);
        close();
      } catch {
        status.textContent = "The upload failed. Please try again.";
      }
    };
    element.replaceChildren(
      make("ul", {}, ...pictures.map(({ name }) => make("li", {}, name))),
      status,
      make(
        "div",
        { class: "row" },
        button("Cancel", close, { class: "cancel" }),
        button(
          "Upload",
          () => {
            void upload();
          },
          { class: "primary confirm" }
        )
      )
    );
    element.hidden = false;
  };
  input.addEventListener("change", () => offer([...(input.files ?? [])]));
  target.addEventListener("dragover", (event) => event.preventDefault());
  target.addEventListener("drop", (event) => {
    event.preventDefault();
    offer([...(event.dataTransfer?.files ?? [])]);
  });
  target.addEventListener("paste", (event) => {
    const files = [...(event.clipboardData?.files ?? [])];
    if (files.length > 0) {
      event.preventDefault();
      offer(files);
    }
  });
  return {
    choose: () => input.click(),
    element: make("div", {}, input, element),
  };
};
