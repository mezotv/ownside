import { element } from "@ownside/widget/dom";
import { createHost } from "@ownside/widget/host";

export type PreviewState =
  | "active"
  | "expired"
  | "failed"
  | "loading"
  | "waiting";

const texts: Record<PreviewState, string> = {
  active: "Shows the saved draft. Sign-ups in this preview are real.",
  expired: "This link no longer works. Start a new preview in the form editor.",
  failed: "The draft did not load. Trying again soon.",
  loading: "Loading the draft…",
  waiting: "This page has no place for the embedded form yet.",
};
const height = 48;
const styles = `
:host{font:500 14px/1.2 system-ui,sans-serif}
.bar{position:fixed;inset:0 0 auto;z-index:var(--ownside-layer);display:flex;align-items:center;gap:8px;box-sizing:border-box;height:${height}px;padding:0 16px;border-bottom:1px solid #cfd3d8;background:#fff;color:#1b1d20}
.bar.small{inset:auto 16px 16px auto;height:auto;padding:8px;border:1px solid #cfd3d8;border-radius:6px}
.note{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.bar :is(button,select){box-sizing:border-box;height:32px;padding:0 10px;border:1px solid #9aa1a9;border-radius:6px;background:#fff;color:inherit;font:inherit;white-space:nowrap}
.bar button:enabled{cursor:pointer}
.bar button:disabled{opacity:.5}
.bar :focus-visible{outline:2px solid #1c65ad;outline-offset:2px}
.small>:not(.toggle){display:none}
@media (max-width:600px){.title{display:none}.bar{gap:4px;padding:0 8px}}
`;

/** Make room above the page. Returns a function that takes it back. */
const reserveSpace = () => {
  const root = document.documentElement;
  const { style } = root;
  const value = style.getPropertyValue("padding-top");
  const priority = style.getPropertyPriority("padding-top");
  const present =
    Number(getComputedStyle(root).paddingTop.replace("px", "")) || 0;
  style.setProperty("padding-top", `${present + height}px`, "important");
  return () => {
    style.removeProperty("padding-top");
    if (value) {
      style.setProperty("padding-top", value, priority);
    }
    if (style.length === 0) {
      root.removeAttribute("style");
    }
  };
};

export interface PreviewBarOptions {
  onExit: () => void;
  onOpen: () => void;
  onSelect: (versionId: string) => void;
  signal: AbortSignal;
}

const button = (label: string, onClick: () => void, className?: string) => {
  const node = element("button", { class: className, type: "button" }, label);
  node.addEventListener("click", onClick);
  return node;
};

/** The bar that tells the author of a form that the page shows a draft. */
export const createPreviewBar = ({
  onExit,
  onOpen,
  onSelect,
  signal,
}: PreviewBarOptions) => {
  const host = createHost({ id: "klaviyo-form-preview", styles });
  const note = element("div", { class: "note", role: "status" });
  const versions = element("select", { "aria-label": "Version", hidden: true });
  versions.addEventListener("change", () => onSelect(versions.value));
  const open = button("Show form", onOpen);
  open.disabled = true;
  let release: (() => void) | undefined = reserveSpace();
  const bar = element("aside", {
    "aria-label": "Form preview",
    class: "bar",
  });
  const toggle = button(
    "Minimize",
    () => {
      const isSmall = bar.classList.toggle("small");
      toggle.textContent = isSmall ? "Form preview" : "Minimize";
      release?.();
      release = isSmall ? undefined : reserveSpace();
    },
    "toggle"
  );
  bar.append(
    element("strong", { class: "title" }, "Form preview"),
    note,
    versions,
    open,
    button("Leave preview", onExit),
    toggle
  );
  host.root.append(bar);
  let isOpen = false;
  let state: PreviewState = "loading";
  const render = () => {
    bar.dataset.state = state;
    if (note.textContent !== texts[state]) {
      note.textContent = texts[state];
    }
    open.disabled = isOpen || state !== "active";
  };
  render();
  signal.addEventListener(
    "abort",
    () => {
      release?.();
      host.dispose();
    },
    { once: true }
  );
  return {
    /** Say whether the draft is on the page now. */
    setOpen(next: boolean) {
      isOpen = next;
      render();
    },
    setState(next: PreviewState) {
      state = next;
      render();
    },
    /** Offer the versions of a test. One version needs no choice. */
    setVersions(ids: readonly string[], selected: string) {
      versions.hidden = ids.length < 2;
      versions.replaceChildren(
        ...ids.map((id, index) =>
          element("option", { value: id }, `Version ${index + 1}`)
        )
      );
      versions.value = selected;
    },
  };
};
export type PreviewBar = ReturnType<typeof createPreviewBar>;
