import { element, iconButton } from "@ownside/widget/dom";
import { createHost } from "@ownside/widget/host";

export interface Notice {
  message: string;
  status: "bad" | "good" | "warning";
  title: string;
}

const styles = `
.notice{position:fixed;top:20px;right:20px;z-index:var(--ownside-layer);display:flex;gap:12px;align-items:flex-start;max-width:360px;padding:16px}
.notice .mark{flex:none;width:12px;height:12px;margin-top:4px;border-radius:50%;background:#12875a}
.notice .mark.bad{background:#c4283a}
.notice .mark.warning{background:#b86e00}
.notice strong{display:block;margin-bottom:4px}
`;

/** Show a message to the person who installs or checks the tag. */
export const showNotice = (
  signal: AbortSignal,
  { message, status, title }: Notice
) => {
  if (signal.aborted) {
    return;
  }
  const host = createHost({ id: "_hj_notification", styles });
  const closed = new AbortController();
  const close = () => {
    closed.abort();
    host.dispose();
  };
  const button = iconButton("close", "Close");
  button.addEventListener("click", close);
  host.root.append(
    element(
      "div",
      { class: "notice surface enter", role: "status" },
      element("span", { "aria-hidden": "true", class: `mark ${status}` }),
      element("div", {}, element("strong", {}, title), message),
      button
    )
  );
  document.addEventListener(
    "keyup",
    ({ code }) => {
      if (code === "Escape") {
        close();
      }
    },
    { signal: closed.signal }
  );
  signal.addEventListener("abort", close, {
    once: true,
    signal: closed.signal,
  });
};
