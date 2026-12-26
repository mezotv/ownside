import { inspect, isString } from "./detail.js";
import { apiBase, dsnToString } from "./dsn.js";
import type { User } from "./events.js";
import { ownInterface } from "./feedback-elements.js";
import type { Hub } from "./hub.js";

export interface ReportDialogOptions {
  eventId?: string | undefined;
  user?: { email?: string; name?: string };
  lang?: string;
  title?: string;
  subtitle?: string;
  subtitle2?: string;
  labelName?: string;
  labelEmail?: string;
  labelComments?: string;
  labelClose?: string;
  labelSubmit?: string;
  errorGeneric?: string;
  errorFormEntry?: string;
  successMessage?: string;
  onLoad?: () => void;
  onClose?: () => void;
  onError?: (error: Error) => void;
}
const texts = {
  errorFormEntry:
    "Some fields were invalid. Please correct the errors and try again.",
  errorGeneric:
    "An unknown error occurred while submitting your report. Please try again.",
  labelClose: "Close",
  labelComments: "What happened?",
  labelEmail: "Email",
  labelName: "Name",
  labelSubmit: "Submit Crash Report",
  subtitle: "Our team has been notified.",
  subtitle2: "If you’d like to help, tell us what happened below.",
  successMessage: "Your feedback has been sent. Thank you!",
  title: "It looks like we’re having issues.",
};
const styles = `
.backdrop{align-items:center;background:rgb(0 0 0/60%);display:flex;font:14px/1.5 system-ui,sans-serif;inset:0;justify-content:center;position:fixed;z-index:2147483000}
form{background:#fff;border-radius:6px;box-sizing:border-box;color:#2f2936;max-height:90vh;max-width:550px;overflow:auto;padding:24px;width:calc(100% - 32px)}
h2{font-size:20px;margin:0}p{margin:4px 0 16px}
label{display:block;font-weight:600;margin-bottom:12px}
input,textarea{border:1px solid #9b91a5;border-radius:4px;box-sizing:border-box;display:block;font:inherit;margin-top:4px;padding:8px;width:100%}
textarea{min-height:100px;resize:vertical}
button{background:#fff;border:1px solid #6c5fc7;border-radius:4px;color:#4b3fa0;cursor:pointer;font:inherit;margin-right:8px;padding:8px 16px}
button[type=submit]{background:#6c5fc7;color:#fff}[role=alert]{color:#b3261e}
`;

const element = <Tag extends keyof HTMLElementTagNameMap>(
  tag: Tag,
  text = "",
  children: Node[] = []
) => {
  const created = document.createElement(tag);
  created.textContent = text;
  created.append(...children);
  return created;
};
const field = (
  tag: "input" | "textarea",
  name: string,
  label: string,
  value = ""
) => {
  const control = element(tag);
  control.name = name;
  control.required = true;
  control.value = value;
  if (name === "email" && control instanceof HTMLInputElement) {
    control.type = "email";
  }
  return element("label", label, [control]);
};
const nameOf = (user: User) => {
  const { name } = user;
  return isString(inspect(name)) ? String(name) : "";
};

/**
 * Ask the visitor what happened. Sentry serves this dialog as a script, so this is
 * a local form that posts to the same address.
 */
export const showReportDialog = (
  hub: Hub,
  options: ReportDialogOptions = {}
) => {
  const dsn = hub.client?.getDsn();
  if (!dsn) {
    return;
  }
  const eventId = options.eventId || hub.isolationScope.lastEventId();
  if (!eventId) {
    options.onError?.(new Error("No event ID to show the report dialog for"));
    return;
  }
  const label = { ...texts, ...options };
  const user = hub.client?.getOptions()._maskReplay ? {} : hub.scope.getUser();
  const host = element("div");
  host.toggleAttribute(ownInterface, true);
  const root = host.attachShadow({ mode: "open" });
  const title = element("h2", label.title);
  title.id = "title";
  const problem = element("p");
  problem.setAttribute("role", "alert");
  const cancel = element("button", label.labelClose);
  cancel.type = "button";
  const submit = element("button", label.labelSubmit);
  submit.type = "submit";
  const form = element("form", "", [
    title,
    element("p", `${label.subtitle} ${label.subtitle2}`),
    problem,
    field("input", "name", label.labelName, options.user?.name ?? nameOf(user)),
    field(
      "input",
      "email",
      label.labelEmail,
      options.user?.email ?? user.email ?? ""
    ),
    field("textarea", "comments", label.labelComments),
    submit,
    cancel,
  ]);
  form.setAttribute("role", "dialog");
  form.setAttribute("aria-modal", "true");
  form.setAttribute("aria-labelledby", title.id);
  const backdrop = element("div", "", [form]);
  backdrop.className = "backdrop";
  const focused = document.activeElement;
  const remove = () => host.remove();
  const close = () => {
    remove();
    if (focused instanceof HTMLElement) {
      focused.focus();
    }
    options.onClose?.();
  };
  const send = async () => {
    const query = new URLSearchParams({ dsn: dsnToString(dsn), eventId });
    const body = new URLSearchParams();
    for (const [key, value] of new FormData(form)) {
      body.append(key, String(value));
    }
    submit.disabled = true;
    problem.textContent = "";
    try {
      const { ok, status } = await fetch(
        `${apiBase(dsn)}embed/error-page/?${query.toString()}`,
        {
          body,
          method: "POST",
          referrerPolicy: "strict-origin",
          signal: hub.signal,
        }
      );
      if (ok) {
        form.replaceChildren(element("p", label.successMessage), cancel);
        cancel.focus();
      } else {
        problem.textContent =
          status === 400 ? label.errorFormEntry : label.errorGeneric;
      }
    } catch {
      problem.textContent = label.errorGeneric;
    }
    submit.disabled = false;
  };
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    void send();
  });
  form.addEventListener("keydown", ({ key }) => {
    if (key === "Escape") {
      close();
    }
  });
  cancel.addEventListener("click", close);
  root.append(element("style", styles), backdrop);
  document.body.append(host);
  hub.onDispose(remove);
  form.querySelector("input")?.focus();
  options.onLoad?.();
};
